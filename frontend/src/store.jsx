import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, clearToken, getToken, setApiHandlers, setToken } from "./lib/api";
import { forgetData, setCacheUser } from "./lib/cached";
import { loadOpening, loadTabs, loginReads, takeLoaded } from "./lib/load";
import { navigate } from "./lib/router";
import { runBusy } from "./lib/busy";
import { money } from "./lib/format";

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

const load = (k, def) => {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : def;
  } catch {
    return def;
  }
};
const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage full / private mode — app still works */
  }
};

// Everything this app keeps in the browser is under "ge_", and logging out removes exactly that.
// Groovy Kiosk lives at the same address with its own "gp_" keys, which must be left alone.
function forgetOwn(storage, keep) {
  try {
    Object.keys(storage)
      .filter((k) => k.indexOf("ge_") === 0 && k !== keep)
      .forEach((k) => storage.removeItem(k));
  } catch {
    /* private mode */
  }
}

// Opened by someone already logged in: ask for who they are, their screen and the other tabs at once,
// before anything is drawn — the screen then finds its answer on its way instead of asking by itself.
const opening = (() => {
  const u = getToken() ? load("ge_user", null) : null;
  if (!u || !navigator.onLine) return null;
  setCacheUser(u.id);
  const first = loadOpening(u);
  loadTabs(u);
  first.catch(() => {});
  return { first };
})();

export function AppProvider({ children }) {
  const [user, setUser] = useState(() => {
    const u = getToken() ? load("ge_user", null) : null;
    setCacheUser(u ? u.id : 0);
    return u;
  });
  const [settings, setSettingsState] = useState(() => load("ge_settings", {}));
  const [booting, setBooting] = useState(!!getToken());
  // who they are and the settings have come from Google since the app was opened: until then the settings
  // are the ones this phone remembers, and must not be edited
  const [settled, setSettled] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [toasts, setToasts] = useState([]);

  const toast = useCallback((message, type = "info", ms = 2600) => {
    const id = Math.random();
    setToasts((t) => [...t.slice(-2), { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, []);

  const setSettings = useCallback((s) => {
    setSettingsState(s);
    save("ge_settings", s);
  }, []);

  const logoutLocal = useCallback(() => {
    clearToken();
    forgetData();
    setSettled(false);
    // a shared computer: the next person must not see names, salaries or slips left in the browser
    forgetOwn(localStorage, "ge_last_email");
    forgetOwn(sessionStorage);
    setSettingsState({});
    setUser(null);
    navigate("home", { replace: true }); // the next person starts at Home, not the last screen used
  }, []);

  useEffect(() => {
    setApiHandlers({
      authExpired: () => {
        logoutLocal();
        toast("Please log in again", "warn");
      },
    });
  }, [logoutLocal, toast]);

  const settle = useCallback(
    (d) => {
      setCacheUser(d.user.id);
      setUser(d.user);
      setSettings(d.settings);
      save("ge_user", d.user);
      setSettled(true);
      return d;
    },
    [setSettings],
  );
  const bootstrap = useCallback(async () => settle((await api("bootstrap")).data), [settle]); // also "try again", from Settings

  // on app open: refresh who we are and the settings in the background (the saved copy shows instantly)
  useEffect(() => {
    if (!getToken()) return;
    (opening ? opening.first.then(settle) : bootstrap())
      .catch((e) => {
        if (e.code !== "AUTH_EXPIRED") toast(e.message, "error");
      })
      .finally(() => setBooting(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const login = useCallback(
    async (email, password) => {
      // the first screen's figures come along with the login, so it needn't come straight back for them
      const first = loginReads();
      const r = await api("login", { email, password, device: navigator.userAgent.slice(0, 100), reads: first.reads });
      setToken(r.data.token);
      setCacheUser(r.data.user.id);
      const boot = takeLoaded(first.list, r.data.loaded);
      if (boot) {
        navigate("home", { replace: true }); // always start on Home, whatever the last person had open
        settle(boot);
        loadTabs(boot.user);
        return;
      }
      // an older server, or a login whose reply was lost and asked for again
      setBooting(true);
      setUser(r.data.user);
      save("ge_user", r.data.user);
      try {
        await bootstrap();
        navigate("home", { replace: true });
      } finally {
        setBooting(false);
      }
    },
    [bootstrap, settle],
  );

  // the screen is blocked until this browser is fully logged out
  const logout = useCallback(
    () =>
      runBusy("Logging out…", async () => {
        try {
          await api("logout");
        } catch {
          /* already logged out server-side */
        }
        logoutLocal();
      }),
    [logoutLocal],
  );

  const symbol = settings.currency_symbol || "₹";
  const value = {
    user,
    settings, setSettings,
    booting, settled, refreshMe: bootstrap, online,
    login, logout,
    toast, toasts,
    symbol,
    inr: (n) => money(n, symbol), // an amount as this company writes it
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
