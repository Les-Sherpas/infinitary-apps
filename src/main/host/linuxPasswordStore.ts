import koffi from "koffi";

/**
 * Which password store Chromium uses for the key that encrypts a profile's
 * cookies, chosen on Linux before Chromium reads it (docs/task-browser.md,
 * "Signed-in sites").
 *
 * Chromium's own store on Linux is the Secret Service's default keyring. When
 * that keyring is locked, Chromium asks the store to unlock it, and the store
 * opens a system prompt. With no display the prompt fails; GNOME Keyring 46
 * keeps one descriptor open for each failed prompt, and once it has run out it
 * never completes a prompt, while Chromium waits with no limit: the task
 * browser's kept profile never loads its cookies (#1954). So the app reads the
 * keyring first, with no prompt and a short limit, and starts Chromium with
 * its basic store where the keyring could not give its key without one.
 * A locked keyring already left Chromium on its fixed key wherever the prompt
 * failed, so this changes what is on disk only where a person would have
 * answered the prompt.
 *
 * This module imports nothing of the app's, so a probe's plain Node child can
 * load it (docs/testing.md, "Imports plain Node can load").
 */

/** What the default keyring said, read with no prompt. */
export type KeyringReading =
  /** Chromium reads its key from it with no prompt. */
  | "unlocked"
  /** Chromium would ask the store to unlock it, which opens a prompt. */
  | "locked"
  /** No default keyring: Chromium would ask the store to make one, which opens a prompt. */
  | "no-keyring"
  /** The store did not answer within the limit, or failed: Chromium could wait on it. */
  | "unanswered"
  /** No session bus or no Secret Service on it: Chromium falls back to its basic store itself. */
  | "no-store";

/**
 * The whole read's limit. A store that answers at all answers in a few
 * milliseconds, and one started on demand in well under a second; the limit
 * is what a sick store can add to the app's start.
 */
export const KEYRING_READ_LIMIT_MS = 2_000;

/** The part of Electron's `app.commandLine` the choice needs. */
export type PasswordStoreCommandLine = {
  hasSwitch: (name: string) => boolean;
  appendSwitch: (name: string, value?: string) => void;
};

// i18n-exempt: Chromium's command-line switch and its value
const PASSWORD_STORE_SWITCH = "password-store";
const BASIC_STORE = "basic";

/**
 * Starts Chromium with its basic password store where the keyring would ask
 * for a prompt or keep Chromium waiting; elsewhere Chromium keeps its own
 * choice. Called before Chromium reads its switches. Answers the reading
 * when it read the keyring, undefined when it did not.
 */
export function choosePasswordStore(options: {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  commandLine: PasswordStoreCommandLine;
  read: () => KeyringReading;
}): KeyringReading | undefined {
  if (options.platform !== "linux") return undefined;
  // A store named at launch, by the person or a test's loader, stands.
  if (options.commandLine.hasSwitch(PASSWORD_STORE_SWITCH)) return undefined;
  // Chromium keeps its key in KWallet on KDE, never in the Secret Service.
  if (
    (options.env.XDG_CURRENT_DESKTOP ?? "")
      .split(":")
      .some((desktop) => desktop.trim().toUpperCase() === "KDE")
  )
    return undefined;
  const reading = options.read();
  if (reading === "locked" || reading === "no-keyring" || reading === "unanswered")
    options.commandLine.appendSwitch(PASSWORD_STORE_SWITCH, BASIC_STORE);
  return reading;
}

// i18n-exempt: the Secret Service's bus name, object path and interfaces
const SECRET_BUS_NAME = "org.freedesktop.secrets";
const SERVICE_PATH = "/org/freedesktop/secrets";
const SERVICE_INTERFACE = "org.freedesktop.Secret.Service";
const COLLECTION_INTERFACE = "org.freedesktop.Secret.Collection";
const PROPERTIES_INTERFACE = "org.freedesktop.DBus.Properties";
/** `G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT | MESSAGE_BUS_CONNECTION`. */
const BUS_CLIENT = 1 | 8;
/**
 * The bus's answers that say nothing serves the Secret Service: no owner and
 * nothing to start, or a start that failed. Chromium's own read fails the
 * same way at once and falls back to its basic store.
 */
const NO_SERVICE_ERRORS = [
  "org.freedesktop.DBus.Error.ServiceUnknown",
  "org.freedesktop.DBus.Error.NameHasNoOwner",
  "org.freedesktop.DBus.Error.Spawn.",
];

const isNull = (pointer: unknown) => pointer == null || pointer === 0n || pointer === 0;

/**
 * Reads the default keyring's lock on the session bus at `address`, with no
 * prompt: the Secret Service's ReadAlias and the collection's Locked
 * property, neither of which ever opens one. Every call waits at most what is
 * left of `limitMs`. The calls are synchronous on purpose: Chromium reads its
 * switches once this module's caller returns, before any later turn of the
 * event loop could carry an answer.
 */
export function readDefaultKeyring(
  address: string | undefined,
  limitMs = KEYRING_READ_LIMIT_MS,
): KeyringReading {
  if (!address) return "no-store";
  let native: ReturnType<typeof bindGio>;
  try {
    native = bindGio();
  } catch {
    return "no-store";
  }
  const gio = native;
  const deadline = Date.now() + limitMs;
  const error: [unknown] = [null];
  const bus = gio.connect(address, BUS_CLIENT, null, null, error);
  if (!isNull(error[0])) gio.errorFree(error[0]);
  if (isNull(bus)) return "no-store";

  /** One call's first value, or the reading its failure gives. */
  const ask = (
    path: string,
    iface: string,
    method: string,
    args: readonly string[],
    answer: "(o)" | "(v)",
  ): { said: unknown } | { failed: KeyringReading } => {
    const left = deadline - Date.now();
    if (left <= 0) return { failed: "unanswered" };
    const params = gio.sink(
      gio.tuple(
        args.map((arg) => gio.text(arg)),
        args.length,
      ),
    );
    const type = gio.typeNew(answer);
    const failed: [unknown] = [null];
    try {
      const said = gio.call(
        bus,
        SECRET_BUS_NAME,
        path,
        iface,
        method,
        params,
        type,
        0,
        left,
        null,
        failed,
      );
      if (!isNull(failed[0])) {
        const remote = gio.remoteError(failed[0]);
        const name = isNull(remote) ? "" : (koffi.decode(remote, "char", -1) as string);
        if (!isNull(remote)) gio.free(remote);
        gio.errorFree(failed[0]);
        if (!isNull(said)) gio.variantUnref(said);
        return {
          failed: NO_SERVICE_ERRORS.some((known) => name.startsWith(known))
            ? "no-store"
            : "unanswered",
        };
      }
      if (isNull(said)) return { failed: "unanswered" };
      return { said };
    } finally {
      gio.typeFree(type);
      gio.variantUnref(params);
    }
  };
  const first = <T>(said: unknown, read: (value: unknown) => T): T => {
    const value = gio.child(said, 0);
    try {
      return read(value);
    } finally {
      gio.variantUnref(value);
      gio.variantUnref(said);
    }
  };

  try {
    // i18n-exempt: a D-Bus method name and the Secret Service's alias
    const alias = ask(SERVICE_PATH, SERVICE_INTERFACE, "ReadAlias", ["default"], "(o)");
    if ("failed" in alias) return alias.failed;
    const collection = first(alias.said, (value) => gio.readText(value, null) as string);
    if (collection === "/") return "no-keyring";
    // i18n-exempt: a D-Bus method name and a collection's property name
    const locked = ask(
      collection,
      PROPERTIES_INTERFACE,
      "Get",
      [COLLECTION_INTERFACE, "Locked"],
      "(v)",
    );
    if ("failed" in locked) return locked.failed;
    return first(locked.said, (boxed) => {
      const value = gio.unbox(boxed);
      try {
        return gio.readBoolean(value) !== 0 ? "locked" : "unlocked";
      } finally {
        gio.variantUnref(value);
      }
    });
  } finally {
    gio.close(bus, null, null);
    gio.unref(bus);
  }
}

let bound: ReturnType<typeof loadGio> | undefined;

function bindGio() {
  bound ??= loadGio();
  return bound;
}

function loadGio() {
  const glib = koffi.load("libglib-2.0.so.0");
  const gio = koffi.load("libgio-2.0.so.0");
  const objects = koffi.load("libgobject-2.0.so.0");
  const outError = koffi.out(koffi.pointer("void *"));
  // i18n-exempt: C declarations, read by no one
  return {
    connect: gio.func("g_dbus_connection_new_for_address_sync", "void *", [
      "const char *",
      "int",
      "void *",
      "void *",
      outError,
    ]),
    call: gio.func("g_dbus_connection_call_sync", "void *", [
      "void *",
      "const char *",
      "const char *",
      "const char *",
      "const char *",
      "void *",
      "void *",
      "int",
      "int",
      "void *",
      outError,
    ]),
    close: gio.func("g_dbus_connection_close_sync", "int", ["void *", "void *", "void *"]),
    remoteError: gio.func("g_dbus_error_get_remote_error", "void *", ["void *"]),
    unref: objects.func("g_object_unref", "void", ["void *"]),
    errorFree: glib.func("g_error_free", "void", ["void *"]),
    free: glib.func("g_free", "void", ["void *"]),
    typeNew: glib.func("g_variant_type_new", "void *", ["const char *"]),
    typeFree: glib.func("g_variant_type_free", "void", ["void *"]),
    text: glib.func("g_variant_new_string", "void *", ["const char *"]),
    tuple: glib.func("g_variant_new_tuple", "void *", ["void **", "size_t"]),
    sink: glib.func("g_variant_ref_sink", "void *", ["void *"]),
    child: glib.func("g_variant_get_child_value", "void *", ["void *", "size_t"]),
    unbox: glib.func("g_variant_get_variant", "void *", ["void *"]),
    readText: glib.func("g_variant_get_string", "const char *", ["void *", "void *"]),
    readBoolean: glib.func("g_variant_get_boolean", "int", ["void *"]),
    variantUnref: glib.func("g_variant_unref", "void", ["void *"]),
  };
}
