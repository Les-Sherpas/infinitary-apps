import ts from "typescript";

/** Alias tracking stays local: a name used for a gate in one function can mean something else in another. */
export function holdReadsIn(text: string, path = ""): { line: number; store: string }[] {
  if (!/\b(gate|TaskGate|isGate|gateKind)\b/.test(text)) return [];
  const source = ts.createSourceFile("holds.ts", text, ts.ScriptTarget.Latest, true);
  const lines = new Map<number, string>();
  const count = (node: ts.Node, store: string) =>
    lines.set(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, store);
  const key = (node: ts.Node) => ts.isPropertyAccessExpression(node) ? node.name.text
    : ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) ? node.argumentExpression.text : undefined;
  let aliases = new Set<string>();
  let helpers = new Set(["isGate", "gateKind"]);
  function raw(node: ts.Node): boolean {
    if (ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)) return raw(node.expression);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return raw(node.left);
    if (ts.isIdentifier(node)) return aliases.has(node.text);
    if (!(ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) || key(node) !== "gate") return false;
    return true;
  }
  function bind(name: ts.BindingName, fromGate: boolean) {
    if (ts.isIdentifier(name)) {
      if (fromGate) aliases.add(name.text);
      else aliases.delete(name.text);
    } else if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        const property = (element.propertyName ?? element.name).getText(source);
        if (fromGate && property === "kind") count(element, "gate kind");
        bind(element.name, property === "gate");
      }
    }
  }
  function visit(node: ts.Node) {
    const outer = aliases;
    const outerHelpers = helpers;
    if (ts.isFunctionLike(node) || ts.isBlock(node)) {
      aliases = new Set(outer);
      helpers = new Set(outerHelpers);
    }
    if (ts.isImportSpecifier(node) && helpers.has(node.propertyName?.text ?? node.name.text)) helpers.add(node.name.text);
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
      const fromOwner = node.initializer && ts.isCallExpression(node.initializer) && node.initializer.expression.getText(source) === "taskHolds";
      if (!fromOwner) bind(node.name, Boolean(node.initializer && raw(node.initializer)) || Boolean(node.type && /^TaskGate\b/.test(node.type.getText(source))));
      if (ts.isIdentifier(node.name) && node.initializer && helpers.has(node.initializer.getText(source))) helpers.add(node.name.text);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left) && raw(node.right)) aliases.add(node.left.text);
    if (ts.isCallExpression(node) && helpers.has(key(node.expression) ?? node.expression.getText(source))) count(node, "gate helper");
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && key(node) === "kind" && (raw(node.expression) || node.expression.getText(source) === "gate")) count(node, "gate kind");
    if (ts.isExpression(node) && raw(node)) {
      const parent = node.parent;
      // A proposed gate being copied to a new row, a consent key and a settlement refusal
      // are not persisted task gates. Never exempt an alias or a read of kind.
      if (ts.isPropertyAccessExpression(node) && (
        (path.endsWith("/intake.ts") && /^(input|wait)\.gate$/.test(node.getText(source))) ||
        (path.endsWith("/firstmateContext.ts") && node.getText(source) === "entry?.gate") ||
        (path.endsWith("/cardActions.ts") && node.getText(source) === "allowanceOffer.gate") ||
        (path.endsWith("/outsideYeses.ts") && node.getText(source) === "yes.gate") ||
        (path.endsWith("/settleService.ts") && node.getText(source) === "looked.gate")
      )) return;
      if (((ts.isIfStatement(parent) || ts.isWhileStatement(parent)) && parent.expression === node)
        || (ts.isConditionalExpression(parent) && parent.condition === node)
        || (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken)
        || (ts.isCallExpression(parent) && parent.expression.getText(source) === "Boolean")
        || (ts.isBinaryExpression(parent) && (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || parent.operatorToken.kind === ts.SyntaxKind.BarBarToken || /^(null|undefined)$/.test((parent.left === node ? parent.right : parent.left).getText(source)) && parent.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken))) count(node, "gate presence");
    }
    ts.forEachChild(node, visit);
    aliases = outer;
    helpers = outerHelpers;
  }
  visit(source);
  return Array.from(lines, ([line, store]) => ({ line, store }));
}
