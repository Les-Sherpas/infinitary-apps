import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, normalize, relative, resolve } from "node:path";
import ts from "typescript";
import { CODE_FILE, unitFiles, VITEST_FILE } from "./unit-files.ts";
import { CONTRACT_DEPENDENCIES } from "./unit-reach-links.ts";
import { foldedPaths, HOLE, holeMatcher } from "./unit-reach-paths.ts";

/**
 * INF-9437's audit, the captain's pick "4. Capped two-hop reach, replacing reactive rows":
 * also select an unedited test file that imports a module importing a changed file,
 * when at most this many test files import that middle module.
 *
 * Tuned by replay (INF-9787's fix 6): over 197 branch-check heads, middle modules with 26 to 40
 * test importers added about 4% of the selected tests' measured seconds and no known catch.
 * The widest known catch in that replay went through a module with 20 test importers.
 * A catch whose middle module grows past the cap needs a row in unit-reach-links.ts.
 */
export const TWO_HOP_IMPORTER_CAP = 25;

/**
 * Served text: words the app serves its agents, which a test reads through
 * the module that builds the prompt (INF-2925's audit: the crew prompt's
 * budget test imports piResources.ts, which imports the generated runbook
 * fallback, two edges from the change). A served-text module is carried like
 * data, one step past the test's own imports, and a test naming a folder
 * that holds it, as the runbook loaders' tests do, reads it too.
 */
export function servedText(path: string): boolean {
  return path.startsWith("resources/runbooks/") || path === "src/core/runbooks/fallback.generated.ts";
}

/**
 * Read the compiler aliases, including renderer UI imports; never build a closure.
 *
 * A data file or served text a module imports is part of that module's own text,
 * so every test importing that module directly reads it with no importer cap
 * (INF-2426, INF-2925). Any other changed file also reaches tests two hops away
 * when the middle module has at most `TWO_HOP_IMPORTER_CAP` test importers
 * (INF-9437), so non-hub helpers and barrels are covered without reactive rows.
 */
export function directUnitReach(
  changed: readonly string[],
  files: readonly string[],
  root: string,
  lockfilePatch = "",
): string[] {
  if (changed.length === 0) return [];
  const changedSet = new Set(changed);
  const subjects = new Set(changed.filter((file) => !VITEST_FILE.test(file)));
  const matchesContract = (file: string) =>
    CONTRACT_DEPENDENCIES.some(
      ({ owns, readers, includeTests }) =>
        readers.includes(file) &&
        (includeTests ? changed : [...subjects]).some((path) => owns(path, root, lockfilePatch)),
    );
  if (subjects.size === 0) {
    return files.filter((file) => !changedSet.has(file) && matchesContract(file)).sort();
  }
  // A deleted module still has direct importers that must run, so it resolves as if it were there.
  const missing = [...subjects].filter((file) => !existsSync(join(root, file)));
  const { aliasTargets, target, isLocalSpecifier, importerCounts } = resolverFor(root, missing);
  const quickTokens = (file: string): string[] => {
    const stem = basename(file).replace(/\.[cm]?[jt]sx?$/, "");
    const tokens = [stem];
    if (stem === "index") tokens.push(basename(dirname(file)));
    for (const alias of aliasTargets.get(file) ?? []) tokens.push(alias);
    return tokens;
  };
  const data = [...subjects].filter((file) => !CODE_FILE.test(file) || servedText(file));
  // A module is imported without its extension; data keeps its own.
  const dataNames = [...new Set(data.flatMap(quickTokens))];
  const subjectNames = [...new Set([...subjects].flatMap(quickTokens))];
  /** Whether the module `imported` names a dependency `wanted` accepts, read only when its text names one of `names`. */
  const imports = (
    imported: string,
    names: readonly string[],
    wanted: (file: string) => boolean,
  ): boolean => {
    const module = moduleFacts(root, imported);
    if (!names.some((name) => module.text.includes(name))) return false;
    const from = join(root, imported);
    return moduleSpecifiers(module).some((specifier) => {
      const file = target(specifier, from);
      return file !== undefined && wanted(file);
    });
  };
  const readsData = new Map<string, boolean>();
  /** Whether a module a test imports imports a changed data file itself. */
  const importsChangedData = (imported: string): boolean => {
    // A package never imports a project file.
    if (data.length === 0 || VITEST_FILE.test(imported) || imported.includes("node_modules/"))
      return false;
    let found = readsData.get(imported);
    if (found === undefined) {
      found = CODE_FILE.test(imported) && imports(imported, dataNames, (file) => data.includes(file));
      readsData.set(imported, found);
    }
    return found;
  };
  const readsSubject = new Map<string, boolean>();
  /** Whether a middle module directly imports any changed non-test file. */
  const importsSubject = (imported: string): boolean => {
    if (VITEST_FILE.test(imported) || imported.includes("node_modules/") || !CODE_FILE.test(imported))
      return false;
    let found = readsSubject.get(imported);
    if (found === undefined) {
      found = imports(imported, subjectNames, (file) => subjects.has(file));
      readsSubject.set(imported, found);
    }
    return found;
  };
  const withinTwoHopCap = (mid: string): boolean =>
    (importerCounts().get(mid) ?? 0) <= TWO_HOP_IMPORTER_CAP;
  const holeMatches = holeMatcher(root);
  return files
    .filter((file) => {
      if (changedSet.has(file)) return false;
      if (matchesContract(file)) return true;
      const facts = testFacts(root, file, target, isLocalSpecifier);
      const directImports: string[] = [];
      const pathMatches = (value: string) => {
        if (!value) return false;
        const candidates = [normalize(value), normalize(join(dirname(file), value))];
        return [...subjects].some(
          (subject) =>
            candidates.includes(subject) ||
            // A test that loads the runbook folder serves every runbook in it.
            (servedText(subject) &&
              candidates.some(
                (folder) => servedText(`${folder}/`) && subject.startsWith(`${folder}/`),
              )),
        );
      };
      if (
        facts.folded.some((path) =>
          path.includes(HOLE)
            ? [...subjects].some((subject) => holeMatches(path, subject))
            : pathMatches(path),
        )
      )
        return true;
      const from = resolve(root, file);
      for (const specifier of facts.specifiers) {
        const imported = target(specifier, from);
        if (!imported) continue;
        if (subjects.has(imported) || importsChangedData(imported)) return true;
        directImports.push(imported);
      }
      if (facts.literals.some(pathMatches)) return true;
      // Workflow readers iterate names inside a literal directory. Keep that
      // directory's candidates rather than trying to execute the test.
      if (facts.folders.some((folder) => [...subjects].some((subject) => subject.startsWith(folder))))
        return true;
      return directImports.some((mid) => importsSubject(mid) && withinTwoHopCap(mid));
    })
    .sort();
}

/** The module an import, an export, `import()` or `require()` names. */
function specifierOf(node: ts.Node): string | undefined {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier &&
    ts.isStringLiteral(node.moduleSpecifier)
  )
    return node.moduleSpecifier.text;
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))
  ) {
    const specifier = node.arguments[0];
    if (specifier && ts.isStringLiteral(specifier)) return specifier.text;
  }
  return undefined;
}

type Resolve = (specifier: string, from: string) => string | undefined;

type Resolver = {
  aliasTargets: Map<string, string[]>;
  target: Resolve;
  isLocalSpecifier: (specifier: string) => boolean;
  /** Direct test importers of each project module, across every test file in the project. */
  importerCounts: () => Map<string, number>;
};

/*
 * What the chooser reads from the project is kept for the process, keyed by project folder:
 * the files do not change while it runs, and its own check calls it about 30 times. Reading
 * and parsing every test file on each call made tests/unit-reach.test.ts take about 12 minutes
 * on the branch check's runner (INF-14765). A test file keeps only the facts read from it, not
 * its syntax tree, since all test files' trees together would take gigabytes.
 */
const resolvers = new Map<string, Resolver>();
const testFactsByFile = new Map<string, TestFacts>();
const moduleFactsByFile = new Map<string, ModuleFacts>();

/**
 * The compiler's resolution for `root`, with each `missing` file (a changed file the change
 * deletes) resolving as if it were still there. Kept per set of missing files, since that
 * changes where a specifier can resolve.
 */
function resolverFor(root: string, missing: readonly string[]): Resolver {
  const key = [root, ...[...missing].sort()].join("\0");
  const known = resolvers.get(key);
  if (known) return known;
  const paths: Record<string, string[]> = {};
  let options: ts.CompilerOptions = {};
  for (const name of ["tsconfig.node.json", "tsconfig.web.json"]) {
    const config = ts.readConfigFile(join(root, name), ts.sys.readFile);
    if (config.error)
      throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
    const converted = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root);
    if (converted.errors.length)
      throw new Error(ts.flattenDiagnosticMessageText(converted.errors[0]!.messageText, "\n"));
    options = converted.options;
    Object.assign(paths, options.paths);
  }
  options.paths = paths;
  const aliasTargets = new Map<string, string[]>();
  for (const [alias, targets] of Object.entries(paths)) {
    if (alias.includes("*")) continue;
    for (const raw of targets) {
      const normalized = normalize(raw);
      const list = aliasTargets.get(normalized) ?? [];
      list.push(alias);
      aliasTargets.set(normalized, list);
    }
  }
  const cache = ts.createModuleResolutionCache(root, (file) => file, options);
  const deleted = new Set(missing);
  const host: ts.ModuleResolutionHost = {
    ...ts.sys,
    fileExists: (file) => deleted.has(file.slice(root.length + 1)) || ts.sys.fileExists(file),
  };
  const resolved = new Map<string, string | undefined>();
  /** The project file a specifier names, ignoring a bundler query such as `?raw`. */
  const target: Resolve = (specifier, from) => {
    const memo = `${from}\0${specifier}`;
    if (resolved.has(memo)) return resolved.get(memo);
    const bare = specifier.replace(/\?.*$/, "");
    const found =
      ts.resolveModuleName(bare, from, options, host, cache).resolvedModule?.resolvedFileName ??
      (bare.startsWith(".") ? resolve(dirname(from), bare) : undefined);
    const file = found === undefined ? undefined : relative(root, found);
    const result = file && !file.startsWith("..") ? file : undefined;
    resolved.set(memo, result);
    return result;
  };
  const aliasPrefixes = Object.keys(paths).map((key) =>
    key.endsWith("/*") ? key.slice(0, -1) : key,
  );
  const isLocalSpecifier = (specifier: string) =>
    specifier.startsWith(".") ||
    aliasPrefixes.some((prefix) =>
      prefix.endsWith("/") ? specifier.startsWith(prefix) : specifier === prefix,
    );
  let counts: Map<string, number> | undefined;
  /**
   * Counted across the whole project in one pass so a narrow `files` argument never
   * undercounts a hub module.
   */
  const importerCounts = (): Map<string, number> => {
    if (counts === undefined) {
      counts = new Map<string, number>();
      for (const testFile of unitFiles(root)) {
        const seen = new Set<string>();
        const from = resolve(root, testFile);
        for (const specifier of testFacts(root, testFile, target, isLocalSpecifier).named) {
          if (!isLocalSpecifier(specifier)) continue;
          const imported = target(specifier, from);
          if (imported && !imported.includes("node_modules/")) seen.add(imported);
        }
        for (const imported of seen) counts.set(imported, (counts.get(imported) ?? 0) + 1);
      }
    }
    return counts;
  };
  const resolver = { aliasTargets, target, isLocalSpecifier, importerCounts };
  resolvers.set(key, resolver);
  return resolver;
}

const IMPORT_SPECIFIER = /(?:from|import|require)\s*\(?\s*["']([^"']+)["']/g;

type TestFacts = {
  /** Every module the test imports, exports or loads, in source order. */
  specifiers: string[];
  /** Every string the test writes out, and every `join` or `resolve` over string pieces alone. */
  literals: string[];
  /** The leading text of each template that starts with a folder, such as `.github/workflows/`. */
  folders: string[];
  /** The paths it computes from constants (foldedPaths). */
  folded: readonly string[];
  /** Specifiers a quick text match finds, which the importer count reads. */
  named: string[];
};

/** What the chooser reads from the test file `file`, read and parsed once per process. */
function testFacts(root: string, file: string, target: Resolve, isLocal: (specifier: string) => boolean): TestFacts {
  const absolute = join(root, file);
  const known = testFactsByFile.get(absolute);
  if (known) return known;
  const text = readFileSync(absolute, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const facts: TestFacts = {
    specifiers: [],
    literals: [],
    folders: [],
    folded: foldedPaths(root, file, source, target, isLocal),
    named: [...text.matchAll(IMPORT_SPECIFIER)].map(([, specifier]) => specifier ?? "").filter(Boolean),
  };
  const visit = (node: ts.Node): void => {
    const specifier = specifierOf(node);
    if (specifier !== undefined) facts.specifiers.push(specifier);
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) facts.literals.push(node.text);
    else if (ts.isTemplateExpression(node)) {
      if (node.head.text.endsWith("/")) facts.folders.push(node.head.text);
    } else if (ts.isCallExpression(node)) {
      const name = ts.isIdentifier(node.expression)
        ? node.expression.text
        : ts.isPropertyAccessExpression(node.expression)
          ? node.expression.name.text
          : "";
      if (name === "join" || name === "resolve") {
        const parts = node.arguments
          .filter((arg) => ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))
          .map((arg) => arg.text);
        if (parts.length) facts.literals.push(join(...parts));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  testFactsByFile.set(absolute, facts);
  return facts;
}

type ModuleFacts = { file: string; text: string; specifiers?: string[] };

/** A project module's text, empty when it does not exist, read once per process. */
function moduleFacts(root: string, file: string): ModuleFacts {
  const absolute = join(root, file);
  let facts = moduleFactsByFile.get(absolute);
  if (!facts) {
    facts = { file, text: existsSync(absolute) ? readFileSync(absolute, "utf8") : "" };
    moduleFactsByFile.set(absolute, facts);
  }
  return facts;
}

/** The modules a project module imports, parsed only when first asked. */
function moduleSpecifiers(module: ModuleFacts): string[] {
  if (module.specifiers === undefined) {
    const found: string[] = [];
    const visit = (node: ts.Node): void => {
      const specifier = specifierOf(node);
      if (specifier !== undefined) found.push(specifier);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(module.file, module.text, ts.ScriptTarget.Latest, true));
    module.specifiers = found;
  }
  return module.specifiers;
}
