import { useCallback, useEffect, useRef, useState } from "react";
import { api, isSince, saveCount } from "./api";

/**
 * Show what this screen showed last time, then quietly replace it.
 *
 * Nearly all of a wait is Google: some three seconds for any answer, whatever the phone. So the last
 * answer for each screen is kept on the device and painted at once, and the fresh one drops in when it
 * arrives. Every visit still asks; nothing is ever taken as "fresh enough" to skip asking.
 *
 * Kept in localStorage under "ge_d_", so it is there when the app is opened again. The owner chose this
 * (an admin's phone holds salaries between openings): it is erased on log out, when a login ends or
 * changes role, and it is never shown to another login, after a week, or in a newer format. If storage
 * is full or blocked the app works as before, from memory.
 *
 * Because what is on screen can be old, a screen must not let anyone change it, or send it to someone,
 * before it is `fresh`.
 */
const PRE = "ge_d_";
const FORMAT = 1; // raise when what a screen keeps changes shape
const WEEK = 7 * 24 * 3600 * 1000;
const ROOM = 600000; // characters; the oldest go first. Groovy Kiosk keeps its own on the same address, and needs the rest
const JUST_NOW = 60000; // an answer this young may be edited, like a page that has been open a minute
const HANDED_OVER = 10000; // how long an answer that came with a login waits for its screen

let userId = 0; // whose data this is; 0 = nobody is logged in and nothing is kept
const memory = new Map(); // key → { t, d, live, saves } — live: from Google since the app was opened
const flying = new Map(); // key → { promise, saves } — asked for, not answered yet
const handed = new Map(); // key → time: answered just now, its screen needn't ask again
const watchers = new Map(); // key → Set of functions

/* ---------- on the device ---------- */

const stored = () => {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(PRE));
  } catch {
    return [];
  }
};

/** Whose phone it is now. Another login, or none, starts with nothing. */
export function setCacheUser(id) {
  const next = Number(id) || 0;
  if (next === userId) return;
  userId = next;
  memory.clear();
  flying.clear();
  handed.clear();
}

/** Forget it all: log out, or a login that has ended. */
export function forgetData() {
  setCacheUser(0);
  sizes = null;
  try {
    stored().forEach((k) => localStorage.removeItem(k));
  } catch {
    /* private mode */
  }
}

function fromDevice(key) {
  try {
    const e = JSON.parse(localStorage.getItem(PRE + key));
    if (!e) return null;
    const age = Date.now() - e.t;
    if (e.v !== FORMAT || e.u !== userId || !(age < WEEK) || age < -WEEK / 7) {
      offDevice(PRE + key);
      return null;
    }
    return { t: e.t, d: e.d, live: false, saves: -1 };
  } catch {
    return null;
  }
}

// how big each entry is and how old: read off the device once, then kept in step
let sizes = null; // storage key → { n, t }
function measure() {
  if (sizes) return sizes;
  sizes = new Map();
  stored().forEach((k) => {
    const s = localStorage.getItem(k) || "";
    sizes.set(k, { n: s.length, t: Number((/"t":(\d+)/.exec(s.slice(0, 80)) || [])[1]) || 0 });
  });
  return sizes;
}

function offDevice(k) {
  if (sizes) sizes.delete(k);
  localStorage.removeItem(k);
}

// the oldest entries go, until `need` more characters fit
function makeRoom(need, but) {
  const all = measure();
  let total = 0;
  all.forEach((x, k) => k !== but && (total += x.n));
  if (total + need <= ROOM) return;
  [...all].filter(([k]) => k !== but).sort((a, b) => a[1].t - b[1].t).forEach(([k, x]) => {
    if (total + need <= ROOM) return;
    offDevice(k);
    total -= x.n;
  });
}

function toDevice(key, e) {
  const k = PRE + key;
  try {
    const s = JSON.stringify({ t: e.t, v: FORMAT, u: userId, d: e.d });
    if (s.length > ROOM / 4) return offDevice(k);
    makeRoom(s.length, k);
    localStorage.setItem(k, s);
    measure().set(k, { n: s.length, t: e.t });
  } catch {
    // full or blocked. Never leave an older copy behind that looks like the last answer.
    try {
      offDevice(k);
    } catch {
      /* private mode */
    }
  }
}

/* ---------- reading and writing ---------- */

function entry(key) {
  if (!userId) return null;
  if (!memory.has(key)) {
    const e = fromDevice(key);
    if (e) memory.set(key, e);
  }
  return memory.get(key) || null;
}

export const cachedData = (key) => {
  const e = entry(key);
  return e ? e.d : null;
};

// answered by Google since the app was opened, not only kept from before
export const isLive = (key) => {
  const e = entry(key);
  return !!e && e.live;
};

const tell = (key) => (watchers.get(key) || []).forEach((fn) => fn());

function put(key, d, saves) {
  if (!userId) return;
  const e = { t: Date.now(), d, live: true, saves };
  memory.set(key, e);
  toDevice(key, e);
  tell(key);
}

/** A save answered with a screen's new figures. An older load still on its way can't overwrite them. */
export function replaceData(key, d) {
  put(key, d, saveCount());
}

/** Answers that came along with the login: the screen that opens next takes them instead of asking. */
export function handOver(key, d) {
  put(key, d, saveCount());
  handed.set(key, Date.now());
}

/**
 * Change what is kept without calling it a fresh answer: after a slip is saved, the month's list shows
 * its new amount while the list itself is asked for again.
 */
export function patchData(key, fn) {
  const e = entry(key);
  if (!e) return;
  const d = fn(e.d);
  if (d === e.d || d === undefined) return;
  const next = { ...e, d };
  memory.set(key, next);
  toDevice(key, next);
  tell(key);
}

export function dropData(key) {
  memory.delete(key);
  try {
    offDevice(PRE + key);
  } catch {
    /* private mode */
  }
  tell(key);
}

/* ---------- asking ---------- */

/**
 * Remember an answer being fetched, so that a screen opened meanwhile waits for it instead of asking
 * again. One asked for before a save is never kept, and never waited for: it may be from before it.
 */
export function track(key, promise) {
  const saves = saveCount();
  const mine = { saves };
  mine.promise = promise.then(
    (d) => {
      if (flying.get(key) === mine) flying.delete(key);
      if (!isSince(saves)) put(key, d, saves);
      return { d, old: isSince(saves) };
    },
    (e) => {
      if (flying.get(key) === mine) flying.delete(key);
      throw e;
    },
  );
  mine.promise.catch(() => {}); // whoever waits for it deals with it
  flying.set(key, mine);
  return mine.promise;
}

export const onItsWay = (key) => {
  const f = flying.get(key);
  return f && !isSince(f.saves) ? f.promise : null;
};

async function ask(key, action, payload) {
  const shared = onItsWay(key);
  if (shared) {
    try {
      const r = await shared;
      if (!r.old) return r.d;
    } catch (e) {
      if (e.code === "AUTH_EXPIRED" || e.code === "FORBIDDEN" || e.code === "NOT_FOUND" || e.code === "OFFLINE") throw e;
      /* what it came with failed: ask by itself */
    }
  }
  // asked again if a save went through while it was on its way
  for (let i = 0; i < 4; i++) {
    const r = await track(key, api(action, payload).then((x) => x.data));
    if (!r.old) return r.d;
    if (i === 3) {
      put(key, r.d, -1); // save after save: show it, though it isn't to be edited
      return r.d;
    }
  }
}

/**
 * { data, at, loading, fresh, failed, reload, replace } for one screen.
 *  - `data` is the last answer kept, then the new one; `at` is when it came (ms)
 *  - `loading`: asking now
 *  - `fresh`: answered since this screen opened, or so recently that it makes no difference. Only then
 *    may it be changed, or sent to anyone
 *  - `failed`: asked, and couldn't be answered: what is shown is the last answer kept
 *  - `replace(d)`: a save answered with the new figures
 * `justNow`: how young an earlier answer may be to count as fresh (ms). Longer only where a screen says so
 * itself when the new answer turns out different from what is being edited.
 */
export function useCachedFetch(key, action, payload, onError, justNow = JUST_NOW) {
  const [, redraw] = useState(0);
  const [state, setState] = useState({ key: null, loading: true, answered: false, failed: false });
  const errRef = useRef(onError);
  errRef.current = onError;
  const sent = useRef(payload);
  sent.current = payload;
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const fn = () => redraw((n) => n + 1);
    if (!watchers.has(key)) watchers.set(key, new Set());
    watchers.get(key).add(fn);
    return () => watchers.get(key).delete(fn);
  }, [key]);

  useEffect(() => {
    let live = true;
    const given = handed.get(key);
    handed.delete(key);
    const e = entry(key);
    if (given && e && e.live && !isSince(e.saves) && Date.now() - given < HANDED_OVER) {
      setState({ key, loading: false, answered: true, failed: false });
      return;
    }
    setState((s) => ({ key, loading: true, answered: s.key === key && s.answered, failed: false }));
    ask(key, action, sent.current)
      .then(() => live && setState({ key, loading: false, answered: true, failed: false }))
      .catch((ex) => {
        if (!live) return;
        setState((s) => ({ key, loading: false, answered: s.key === key && s.answered, failed: true }));
        if (errRef.current) errRef.current(ex);
      });
    return () => {
      live = false;
    };
  }, [key, nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const replace = useCallback(
    (d) => {
      replaceData(key, d);
      setState({ key, loading: false, answered: true, failed: false });
    },
    [key],
  );

  const e = entry(key);
  const mine = state.key === key ? state : { loading: true, answered: false, failed: false };
  const recent = !!e && e.live && !isSince(e.saves) && Date.now() - e.t < justNow;
  return { data: e ? e.d : null, at: e ? e.t : 0, loading: mine.loading, fresh: !!e && e.live && (mine.answered || recent), failed: mine.failed, reload, replace };
}
