import ts from "typescript";

/** A local name for a task gate is still a read, including split lines and nested bindings. */
export function holdReadsIn(text: string): { line: number; store: string }[] {
  if (!/\bgate\b|\bTaskGate\b|\bblockerCleared\b/.test(text)) return [];
  const source = ts.createSourceFile("holds.ts", text, ts.ScriptTarget.Latest, false);
  const gates = new Set(["gate"]);
  const lines = new Map<number,string>();
  const count = (node:ts.Node, store:string) => lines.set(source.getLineAndCharacterOfPosition(node.getStart(source)).line+1,store);
  const key = (node:ts.Node) => ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) ? node.argumentExpression.text : undefined;
  function gate(node:ts.Node):boolean {
    if (ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)) return gate(node.expression);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return gate(node.left);
    return ts.isIdentifier(node) ? gates.has(node.text) : key(node)==="gate";
  }
  function bind(name:ts.BindingName, fromGate:boolean) {
    if(ts.isIdentifier(name)) {
      if(fromGate) gates.add(name.text);
    } else if(ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        const property = (element.propertyName ?? element.name).getText(source);
        if(fromGate && property === "kind") count(element,"gate kind");
        bind(element.name,property === "gate");
      }
    }
  }
  function visit(node:ts.Node) {
    if(ts.isVariableDeclaration(node)||ts.isParameter(node)) bind(node.name,Boolean(node.initializer && gate(node.initializer)) || Boolean(node.type && /\bTaskGate\b/.test(node.type.getText(source))));
    if(ts.isPropertyAccessExpression(node)||ts.isElementAccessExpression(node)) {
      if(key(node)==="kind" && gate(node.expression)) count(node,"gate kind");
      if(key(node)==="blockerCleared") count(node,"blocker clearance");
    }
    ts.forEachChild(node,visit);
  }
  visit(source);
  return Array.from(lines,([line,store])=>({line,store}));
}
