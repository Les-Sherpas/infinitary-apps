import { createRequire } from "node:module";

/**
 * Windows' saved search path: the machine's `Path` and then the person's, as
 * Windows builds them for a program started now. An installer that adds its
 * folder (WinGet, Scoop, Chocolatey, the Path editor in Settings) writes it
 * to the registry; a program already running, as Infinitary is after its
 * window closes to the notification area, keeps the `PATH` it started with,
 * so only a fresh reading names the new folder (`hostPath`, `hostEnv.ts`).
 *
 * The reading is `CreateEnvironmentBlock` with the app's own token and
 * nothing inherited, the same block a new sign-in gets: the machine's and
 * the person's variables from the registry, `%NAME%` expanded as Windows
 * expands them, a variable saved since the app started included, and the
 * two `Path` values joined in that order. It runs in the app's process, so
 * each reading costs no program start, and it reads text as the registry
 * holds it, a folder named in any language included, where `reg.exe`'s
 * answer comes in the console's code page.
 */

/** `TOKEN_QUERY | TOKEN_DUPLICATE`, what `CreateEnvironmentBlock` asks of a primary token. */
const TOKEN_ACCESS = 0x0008 | 0x0002;

/** A handle or an address, which koffi 3 gives as a BigInt; an output slot starts as null. */
type Pointer = bigint;

type Native = {
  currentProcess: () => Pointer;
  openProcessToken: (process: Pointer, access: number, token: [Pointer | null]) => number;
  closeHandle: (handle: Pointer) => number;
  createEnvironmentBlock: (block: [Pointer | null], token: Pointer, inherit: number) => number;
  destroyEnvironmentBlock: (block: Pointer) => number;
  /** One NUL-ended UTF-16 string `offset` bytes into the block. */
  stringAt: (block: Pointer, offset: number) => string;
};

let native: Native | undefined;

/**
 * The system's functions, loaded on the first reading, which only Windows
 * makes: koffi is required here rather than imported, so the many modules
 * that build a child's environment load no native code on a Mac or Linux.
 */
function system(): Native {
  if (native) return native;
  const koffi = createRequire(import.meta.url)("koffi") as typeof import("koffi");
  const kernel32 = koffi.load("kernel32.dll");
  const advapi32 = koffi.load("advapi32.dll");
  const userenv = koffi.load("userenv.dll");
  // i18n-exempt: native function signatures, never shown to a person.
  native = {
    currentProcess: kernel32.func("void * __stdcall GetCurrentProcess()"),
    openProcessToken: advapi32.func(
      "int32_t __stdcall OpenProcessToken(void *process, uint32_t access, _Out_ void **token)",
    ),
    closeHandle: kernel32.func("int32_t __stdcall CloseHandle(void *handle)"),
    createEnvironmentBlock: userenv.func(
      "int32_t __stdcall CreateEnvironmentBlock(_Out_ void **block, void *token, int32_t inherit)",
    ),
    destroyEnvironmentBlock: userenv.func("int32_t __stdcall DestroyEnvironmentBlock(void *block)"),
    // decode.string16 reads the characters at the address; koffi.decode with
    // a "str16" type would read a pointer there and the string it points to,
    // which in a block of characters is an access violation that ends the process.
    stringAt: (block, offset) => koffi.decode.string16(block + BigInt(offset)),
  };
  return native;
}

/**
 * The `Path` among an environment block's `NAME=value` strings, matched
 * without regard to case as Windows matches names. A block's leading `=`
 * entries (`=C:=C:\…`) name no variable.
 */
export function pathInEnvironment(strings: readonly string[]): string | undefined {
  for (const entry of strings) {
    const equals = entry.indexOf("=", 1);
    if (equals > 0 && entry.slice(0, equals).toLowerCase() === "path") {
      return entry.slice(equals + 1);
    }
  }
  return undefined;
}

/**
 * Windows' saved `Path` as one `;`-separated value, or nothing when Windows
 * would not build the block (no profile loaded, a token without the rights,
 * or not Windows at all). Never throws.
 */
export function readWindowsSavedPath(): string | undefined {
  try {
    const api = system();
    const token: [Pointer | null] = [null];
    if (!api.openProcessToken(api.currentProcess(), TOKEN_ACCESS, token)) return undefined;
    const tokenHandle = token[0];
    if (tokenHandle === null) return undefined;
    try {
      const block: [Pointer | null] = [null];
      if (!api.createEnvironmentBlock(block, tokenHandle, 0)) return undefined;
      const start = block[0];
      if (start === null) return undefined;
      try {
        const strings: string[] = [];
        // UTF-16: each string takes two bytes per code unit plus its NUL;
        // an empty string is the block's end.
        for (let offset = 0; ; ) {
          const entry = api.stringAt(start, offset);
          if (entry.length === 0) break;
          strings.push(entry);
          offset += (entry.length + 1) * 2;
        }
        return pathInEnvironment(strings);
      } finally {
        api.destroyEnvironmentBlock(start);
      }
    } finally {
      api.closeHandle(tokenHandle);
    }
  } catch {
    return undefined;
  }
}
