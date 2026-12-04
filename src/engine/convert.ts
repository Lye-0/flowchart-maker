import type { Node as SyntaxNode } from 'web-tree-sitter';
import { summarize, condition, simpleDeclaration, containsCall, call, callRole, type Meaning } from './semantic';
import type { Conversion, Diagnostic, FlowEdge, FlowNode, FlowPage, Shape, SourceRange } from './types';

const WIDTH = 240;
const GAP = 64;
const field = (node: SyntaxNode, name: string) => node.childForFieldName(name);
const range = (node: SyntaxNode): SourceRange => ({ start: node.startIndex, end: node.endIndex, line: node.startPosition.row + 1, endLine: node.endPosition.row + 1 });
const text = (node: SyntaxNode | null) => node?.text.trim() ?? '';
const children = (node: SyntaxNode): SyntaxNode[] => node.namedChildren.filter((n): n is SyntaxNode => n !== null && n.type !== 'comment');
function walk(node: SyntaxNode, fn: (n: SyntaxNode) => void) { fn(node); for (const child of children(node)) walk(child, fn); }
function functionName(node: SyntaxNode): string {
  let n = field(node, 'declarator');
  while (n && n.type !== 'identifier') n = field(n, 'declarator') ?? n.namedChildren[0] ?? null;
  return n?.text ?? 'function';
}
function constantTrue(node: SyntaxNode | null, constants = new Map<string, number>()): boolean {
  if (!node) return true;
  let n = node;
  while (n.type === 'parenthesized_expression' && children(n).length === 1) n = children(n)[0];
  if (n.type === 'identifier' && constants.has(n.text)) return constants.get(n.text) !== 0;
  return n.type === 'number_literal' && /^(?:[1-9][0-9]*|0[xX][0-9a-fA-F]+)[uUlL]*$/.test(n.text) && Number.parseInt(n.text) !== 0;
}
function span(node: SyntaxNode | null): number {
  if (!node) return WIDTH;
  if (node.type === 'if_statement') return span(field(node, 'consequence')) + span(field(node, 'alternative')) + 100;
  if (['for_statement', 'while_statement', 'do_statement'].includes(node.type)) return span(field(node, 'body')) + 150;
  return Math.max(WIDTH, ...children(node).filter(n => ['compound_statement', 'if_statement', 'else_clause', 'for_statement', 'while_statement', 'do_statement'].includes(n.type)).map(span));
}
export function wrapLabel(label: string, max = 26): string[] {
  const lines: string[] = [];
  for (const paragraph of label.split('\n')) {
    let line = '', count = 0;
    for (const c of paragraph) {
      const size = c.charCodeAt(0) > 255 ? 2 : 1;
      if (count + size > max) { lines.push(line); line = ''; count = 0; }
      line += c; count += size;
    }
    lines.push(line);
  }
  return lines;
}
type Tail = { id: string; label?: string };
interface LoopContext { breakId: string; continueId: string; breakLane: number; leftBreakX: number; leftBreakLane: number; continueLane: number; depth: number }

class Builder {
  nodes: FlowNode[] = [];
  edges: FlowEdge[] = [];
  count = 0;
  maxLoopDepth = 0;
  end: FlowNode;
  returns: FlowNode[] = [];
  shadowed = new Set<string>();
  constructor(public name: string, public diagnostics: Diagnostic[], private functions: Set<string>, private macros: Set<string>, private headers: Set<string>, width: number, private constants = new Map<string, number>(), private stringConstants = new Map<string, string>()) {
    this.end = this.add('terminal', '終了', 120, 0);
    this.outerLane = width + 280;
  }
  outerLane: number;
  add(kind: Shape, label: string, x: number, y: number, source?: SyntaxNode) {
    if (this.count >= 1200) throw new Error('図形が多すぎます。関数やコードを分割して変換してください。');
    if (source && label) {
      const used = new Set<string>();
      walk(source, n => { if (n.type === 'identifier' && (this.constants.has(n.text) || this.stringConstants.has(n.text)) && label.includes(n.text)) used.add(n.text); });
      if (used.size) label += '\n' + [...used].map(name => `${name} = ${this.constants.get(name) ?? this.stringConstants.get(name)}`).join('、');
    }
    const lines = wrapLabel(label, kind === 'decision' ? 22 : 26);
    const h = kind === 'junction' ? 2 : Math.max(kind === 'decision' ? 112 : 64, kind === 'decision' ? lines.length * 40 + 80 : lines.length * 20 + 28);
    const node: FlowNode = { id: `n${++this.count}`, kind, label, x, y, w: kind === 'junction' ? 2 : WIDTH, h, range: source ? range(source) : undefined, sourceText: source?.text };
    this.nodes.push(node); return node;
  }
  edge(source: string, target: string, extra: Partial<FlowEdge> = {}) {
    this.edges.push({ id: `e${this.edges.length + 1}`, source, target, from: 'bottom', to: 'top', ...extra });
  }
  connect(tails: Tail[], node: FlowNode) { for (const tail of tails) this.edge(tail.id, node.id, { label: tail.label }); }
  unknown(source: SyntaxNode, x: number, y: number, tails: Tail[], message: string) {
    const node = this.add('unknown', '', x, y, source); this.connect(tails, node);
    this.diagnostics.push({ id: `d${this.diagnostics.length + 1}`, message, range: range(source), nodeId: node.id, page: this.name });
    // Control effects are unknown. Never invent a fall-through connection.
    return { tails: [] as Tail[], y: y + node.h + GAP };
  }
  isBuiltin = (name: string) => this.knownLibrary(name) && !this.functions.has(name) && !this.macros.has(name) && !this.shadowed.has(name);
  diagnose(node: FlowNode, source: SyntaxNode, message: string) {
    node.label = ''; node.unresolved = true;
    this.diagnostics.push({ id: 'd' + (this.diagnostics.length + 1), message, range: range(source), nodeId: node.id, page: this.name });
  }
  renderMeaning(meaning: Meaning, sources: SyntaxNode[], x: number, y: number, tails: Tail[]) {
    const n = this.add(meaning.kind, meaning.label, x, y, sources[0]);
    const last = sources[sources.length - 1];
    n.range = { ...range(sources[0]), end: last.endIndex, endLine: last.endPosition.row + 1 };
    n.sourceText = sources.map(s => s.text).join('\n'); this.connect(tails, n);
    return { tails: [{ id: n.id }], y: y + n.h + GAP };
  }
  sequence(block: SyntaxNode, x: number, y: number, tails: Tail[], loop?: LoopContext) {
    const statements = children(block);
    for (let i = 0; i < statements.length; i++) {
      const child = statements[i];
      const safe = !child.hasError && !this.unsafe(child);
      if (safe && simpleDeclaration(child)) continue;
      // Only omit a final, side-effect-free normal return, never an early return.
      if (safe && i === statements.length - 1 && block.parent?.type === 'function_definition' && child.type === 'return_statement' &&
        (child.text.trim() === 'return;' || (this.name === 'main' && /^return\s+0\s*;$/.test(child.text.trim())))) {
        this.end.range = range(child); this.end.sourceText = child.text; continue;
      }
      if (safe && ['declaration', 'expression_statement'].includes(child.type)) {
        let meaning = summarize(child, this.isBuiltin, this.constants);
        const sources = [child];
        // Combine only adjacent tasks within the same block. Never cross control flow or uncertain code.
        let j = i + 1;
        const skipped: SyntaxNode[] = [];
        while (j < statements.length && simpleDeclaration(statements[j]) && !statements[j].hasError && !this.unsafe(statements[j])) { skipped.push(statements[j]); j++; }
        const next = statements[j];
        if (next && !next.hasError && !this.unsafe(next) && ['declaration', 'expression_statement'].includes(next.type)) {
          const other = summarize(next, this.isBuiltin, this.constants);
          if (meaning.seed && other.random === meaning.seed) {
            meaning = { kind: 'process', label: '乱数を初期化し、\n' + other.label };
            sources.push(...skipped, next); i = j;
          } else if (meaning.prompt && other.input) {
            meaning = { kind: 'input', label: '「' + meaning.prompt + '」と表示し\n' + other.label };
            sources.push(...skipped, next); i = j;
          } else if (meaning.merge && other.merge && !skipped.length && !containsCall(child) && !containsCall(next)) {
            meaning = { kind: 'process', label: meaning.label + '\n' + other.label };
            sources.push(next); i = j;
          }
        }
        const result = this.renderMeaning(meaning, sources, x, y, tails); tails = result.tails; y = result.y;
      } else {
        const result = this.statement(child, x, y, tails, loop); tails = result.tails; y = result.y;
      }
    }
    return { tails, y };
  }
  unsafe(node: SyntaxNode): string | null {
    let reason: string | null = null;
    walk(node, n => {
      if (n.type === 'identifier' && !this.constants.has(n.text) && !this.stringConstants.has(n.text) && this.macros.has(n.text)) reason = `マクロ「${n.text}」の展開結果を確定できません。後続への接続を保留しました。`;
      if (n.type === 'call_expression') {
        const name = text(field(n, 'function'));
        if (this.macros.has(name)) reason = 'マクロによる関数名の置換には未対応です。';
        else if (this.shadowed.has(name)) reason = `「${name}」はローカル変数・引数と同名のため、呼び出し先を確定できません。`;
        else if (['exit', '_Exit', 'abort', 'longjmp', 'setjmp'].includes(name)) reason = `「${name}」による制御の移動には未対応です。`;
        else if (!this.functions.has(name) && !this.knownLibrary(name)) reason = `呼び出し先「${name}」を確定できません。マクロ・関数ポインタなどの可能性があるため空白にしました。`;
      }
      if (n !== node && ['compound_statement', 'asm_expression', 'gnu_asm_expression'].includes(n.type)) reason = '式内の文ブロック・アセンブリには未対応です。';
    });
    return reason;
  }
  knownLibrary(name: string) {
    const groups: Record<string, string[]> = {
      'stdio.h': ['printf', 'puts', 'putchar', 'scanf', 'getchar', 'fgets', 'fputs', 'fprintf', 'fscanf', 'fread', 'fwrite', 'fopen', 'fclose', 'sprintf', 'snprintf', 'sscanf', 'fgetc', 'fputc', 'feof', 'fflush'],
      'stdlib.h': ['rand', 'srand', 'random', 'srandom', 'malloc', 'calloc', 'realloc', 'free', 'atoi', 'atof', 'abs'],
      'time.h': ['time'],
      'math.h': ['sqrt', 'pow', 'sin', 'cos', 'tan', 'floor', 'ceil', 'fabs'],
      'string.h': ['strlen', 'strcmp', 'strcpy', 'strncpy', 'memcpy', 'memset', 'strcat'],
    };
    return Object.entries(groups).some(([header, functions]) => this.headers.has(header) && functions.includes(name));
  }
  statement(node: SyntaxNode, x: number, y: number, tails: Tail[], loop?: LoopContext): { tails: Tail[]; y: number } {
    if (node.type === 'comment') return { tails, y };
    if (node.type === 'compound_statement' || node.type === 'else_clause') {
      return this.sequence(node, x, y, tails, loop);
    }
    if ((node.hasError && !['if_statement', 'while_statement', 'for_statement', 'do_statement'].includes(node.type)) || node.isMissing) return this.unknown(node, x, y, tails, '構文を確定できません。元のコードを修正して再変換してください。');
    if (['preproc_def', 'preproc_function_def'].includes(node.type)) return this.unknown(node, x, y, tails, '関数内のマクロ定義には未対応です。');
    if (node.type === 'if_statement') {
      const cond = field(node, 'condition');
      if (!cond || !field(node, 'consequence')) return this.unknown(node, x, y, tails, '分岐の構造を確定できません。');
      const unsafe = cond.hasError ? '条件式の構文を確定できません。分岐の本体は保持しました。' : this.unsafe(cond);
      const decision = this.add('decision', condition(cond) + 'か？', x, y, cond); this.connect(tails, decision);
      if (unsafe) this.diagnose(decision, cond, unsafe);
      const yes = field(node, 'consequence')!, alternative = field(node, 'alternative');
      const nextY = y + decision.h + GAP;
      const left = this.statement(yes, x, nextY, [{ id: decision.id, label: 'Yes' }], loop);
      const rightX = x + span(yes) + 100;
      const edgeStart = this.edges.length;
      const right = alternative ? this.statement(alternative, rightX, nextY, [{ id: decision.id, label: 'No' }], loop) : { tails: [{ id: decision.id, label: 'No' }], y: nextY };
      if (alternative && this.edges[edgeStart]?.source === decision.id) { this.edges[edgeStart].from = 'right'; }
      const bottom = Math.max(left.y, right.y);
      if (!left.tails.length && !right.tails.length) return { tails: [], y: bottom };
      const join = this.add('junction', '', x + WIDTH / 2 - 1, bottom);
      this.connect(left.tails, join);
      for (const tail of right.tails) {
        const source = this.nodes.find(n => n.id === tail.id)!;
        this.edge(source.id, join.id, { label: tail.label, from: source === decision ? 'right' : 'bottom', to: 'right', via: source === decision ? [{ x: rightX + WIDTH / 2, y: decision.y + decision.h / 2 }, { x: rightX + WIDTH / 2, y: bottom + 1 }] : [{ x: source.x + source.w / 2, y: bottom + 1 }] });
      }
      return { tails: [{ id: join.id }], y: bottom + GAP / 2 };
    }
    if (['for_statement', 'while_statement', 'do_statement'].includes(node.type)) {
      const body = field(node, 'body'), cond = field(node, 'condition'), initializer = field(node, 'initializer'), update = field(node, 'update');
      if (!body) return this.unknown(node, x, y, tails, 'ループ本体の範囲を確定できません。');
      if (initializer) {
        const issue = initializer.hasError ? '初期化式の構文を確定できません。' : this.unsafe(initializer);
        if (issue) { const result = this.unknown(initializer, x, y, tails, issue); tails = result.tails; y = result.y; }
        else if (!simpleDeclaration(initializer)) { const result = this.renderMeaning(summarize(initializer, this.isBuiltin, this.constants), [initializer], x, y, tails); tails = result.tails; y = result.y; }
      }
      const isDo = node.type === 'do_statement';
      const depth = (loop?.depth ?? 0) + 1;
      const returnLane = x - 48 - (this.maxLoopDepth - depth) * 40;
      const start = this.add('loopStart', isDo ? '繰り返し開始' : cond ? `${condition(cond)}${/(以下|以上|未満|真)$/.test(condition(cond)) ? 'の間' : '間'}、繰り返す` : '常に繰り返す', x, y, cond ?? node); this.connect(tails, start);
      const finish = this.add('loopEnd', isDo ? cond ? `${condition(cond)}なら繰り返す` : '' : '繰り返し終了', x, 0, isDo ? cond ?? node : undefined);
      const conditionIssue = cond ? cond.hasError ? '条件式の構文を確定できません。' : this.unsafe(cond) : undefined;
      if (conditionIssue && cond) this.diagnose(isDo ? finish : start, cond, conditionIssue);
      if (isDo && !cond) this.diagnose(finish, node, 'ループ終了条件を確定できません。');
      const after = this.add('junction', '', x + WIDTH / 2 - 1, 0);
      const increment = update ? this.add('process', summarize(update, this.isBuiltin, this.constants).label, x, 0, update) : null;
      const updateIssue = update ? update.hasError ? '更新式の構文を確定できません。' : this.unsafe(update) : undefined;
      if (updateIssue && increment && update) this.diagnose(increment, update, updateIssue);
      const continueTarget = increment ?? finish;
      const result = this.statement(body, x, y + start.h + GAP, [{ id: start.id }], { breakId: after.id, leftBreakX: x, leftBreakLane: returnLane - 20, continueId: continueTarget.id, continueLane: returnLane + 20, breakLane: x + span(body) + 105, depth });
      let bottom = result.y;
      if (increment) { increment.y = bottom; this.connect(result.tails, increment); bottom += increment.h + GAP; }
      finish.y = bottom; this.connect(increment ? updateIssue ? [] : [{ id: increment.id }] : result.tails, finish);
      // Paired loop symbols express repetition implicitly. Their lower exit is normal completion.
      after.y = bottom + finish.h + GAP;
      if (cond && !conditionIssue && !constantTrue(cond, this.constants)) this.edge(finish.id, after.id);
      // Infinite loops have a continuation only when a break can reach it.
      const exits = this.edges.some(e => e.target === after.id);
      return { tails: exits ? [{ id: after.id }] : [], y: after.y + GAP / 2 };
    }
    if (node.type === 'break_statement' || node.type === 'continue_statement') {
      if (!loop) return this.unknown(node, x, y, tails, '対応するループを特定できません。');
      const n = this.add('process', node.type === 'break_statement' ? 'ループを抜ける' : '次の繰り返しへ', x, y, node); this.connect(tails, n);
      // A break in the loop's main column can leave on the left without crossing its branches.
      if (node.type === 'break_statement' && x === loop.leftBreakX) {
        this.edge(n.id, loop.breakId, { from: 'left', to: 'left', via: [{ x: loop.leftBreakLane, y: n.y + n.h / 2 }] });
        return { tails: [], y: y + n.h + GAP };
      }
      this.edge(n.id, node.type === 'break_statement' ? loop.breakId : loop.continueId, { from: node.type === 'break_statement' ? 'right' : 'left', to: node.type === 'break_statement' ? 'right' : 'top', via: [{ x: node.type === 'break_statement' ? loop.breakLane : loop.continueLane, y: n.y + n.h / 2 }] });
      return { tails: [], y: y + n.h + GAP };
    }
    if (node.type === 'return_statement') {
      const unsafe = this.unsafe(node); if (unsafe) return this.unknown(node, x, y, tails, unsafe);
      const value = children(node)[0];
      const returnedCall = value ? call(value) : null;
      const n = this.add(returnedCall ? callRole(returnedCall, this.isBuiltin) : 'process', returnedCall ? `${text(value)}の結果を返す` : value ? `${text(value)} を返す` : '関数から戻る', x, y, node); this.connect(tails, n); this.returns.push(n);
      return { tails: [], y: y + n.h + GAP };
    }
    if (node.type === 'declaration' || node.type === 'expression_statement') {
      if (!children(node).length) return { tails, y };
      const unsafe = this.unsafe(node); if (unsafe) return this.unknown(node, x, y, tails, unsafe);
      if (simpleDeclaration(node)) return { tails, y };
      return this.renderMeaning(summarize(node, this.isBuiltin, this.constants), [node], x, y, tails);
    }
    return this.unknown(node, x, y, tails, `「${node.type}」には未対応です。この範囲を空白にし、後続への接続を保留しました。`);
  }
  build(body: SyntaxNode): FlowPage {
    const loopDepth = (n: SyntaxNode, depth = 0): number => {
      const current = depth + (['for_statement', 'while_statement', 'do_statement'].includes(n.type) ? 1 : 0);
      return Math.max(current, ...children(n).map(child => loopDepth(child, current)));
    };
    this.maxLoopDepth = loopDepth(body);
    const baseX = 120 + Math.max(0, this.maxLoopDepth - 2) * 40;
    this.end.x = baseX;
    const start = this.add('terminal', '開始', baseX, 40);
    // A local name can shadow a known function. Conservatively reject calls to it.
    walk(body.parent ?? body, n => {
      if (n.type === 'parameter_declaration' || n.type === 'init_declarator' || n.type === 'declaration') {
        for (let i = 0; i < n.childCount; i++) {
          if (n.fieldNameForChild(i) !== 'declarator') continue;
          let d = n.child(i);
          if (n.type !== 'parameter_declaration' && d?.type === 'function_declarator' && field(d, 'declarator')?.type === 'identifier') continue;
          while (d && d.type !== 'identifier') d = field(d, 'declarator') ?? children(d)[0] ?? null;
          if (d) this.shadowed.add(d.text);
        }
      }
    });
    const result = this.statement(body, baseX, start.y + start.h + GAP, [{ id: start.id }]);
    this.end.y = result.y + 16; this.connect(result.tails, this.end);
    for (const n of this.returns) {
      const last = n.x === this.end.x && !this.nodes.some(other => other !== this.end && other.y > n.y && other.kind !== 'junction');
      this.edge(n.id, this.end.id, last ? {} : { from: 'right', to: 'right', via: [{ x: this.outerLane, y: n.y + n.h / 2 }, { x: this.outerLane, y: this.end.y + this.end.h / 2 }] });
    }
    for (const e of this.edges) {
      if (e.via?.length === 1) {
        const target = this.nodes.find(n => n.id === e.target)!;
        if (e.to === 'right' || e.to === 'left') e.via.push({ x: e.via[0].x, y: target.y + target.h / 2 });
        else if (e.to === 'top') e.via.push({ x: e.via[0].x, y: target.y - 24 }, { x: target.x + target.w / 2, y: target.y - 24 });
      }
    }
    return { name: this.name, nodes: this.nodes, edges: this.edges, width: Math.max(...this.nodes.map(n => n.x + n.w), ...this.edges.flatMap(e => e.via?.map(p => p.x) ?? [])) + 64, height: this.end.y + this.end.h + 48 };
  }
}

export function convertTree(root: SyntaxNode, source: string): Conversion {
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(source)) throw new Error('コードに使用できない制御文字が含まれています。文字コードを確認してください。');
  const diagnostics: Diagnostic[] = [], pages: FlowPage[] = [];
  const functions = new Set<string>(), macros = new Set<string>(), headers = new Set<string>();

  walk(root, n => { if (['preproc_def', 'preproc_function_def'].includes(n.type)) { const name = field(n, 'name'); if (name) macros.add(name.text); } });
  for (const n of children(root)) {
    if (n.type === 'function_definition') functions.add(functionName(n));
    if (n.type === 'preproc_include') {
      const match = n.text.match(/<([^>]+)>/);
      if (match && ['stdio.h', 'stdlib.h', 'math.h', 'string.h', 'stddef.h', 'stdint.h', 'limits.h', 'float.h', 'time.h'].includes(match[1])) headers.add(match[1]);
      else diagnostics.push({ id: 'd' + (diagnostics.length + 1), range: range(n), message: `ヘッダー ${text(field(n, 'path')) || n.text} の内容は未解析です。図は入力されたコードの構文に基づきます。外部マクロの影響は確認してください。` });
    }
    if (n.type === 'declaration') for (const d of children(n)) if (d.type === 'function_declarator') { const id = field(d, 'declarator'); if (id?.type === 'identifier') functions.add(id.text); }
  }
  // Accept only unique, unconditional top-level numeric or string definitions preceding the function.
  // Redefinitions and undef (including nested/conditional ones) invalidate that name conservatively.
  const definitions = new Map<string, SyntaxNode[]>(), invalidated = new Set<string>();
  walk(root, n => {
    if (['preproc_def', 'preproc_function_def'].includes(n.type)) {
      const name = field(n, 'name')?.text;
      if (name) definitions.set(name, [...(definitions.get(name) ?? []), n]);
    }
    if (n.type === 'preproc_call' && /^#\s*undef\b/.test(n.text)) {
      const name = n.text.match(/^#\s*undef\s+([A-Za-z_]\w*)/); if (name) invalidated.add(name[1]);
    }
  });
  const constantsBefore = (fn: SyntaxNode) => {
    const result = new Map<string, number>(), strings = new Map<string, string>();
    for (const [name, entries] of definitions) {
      const d = entries[0];
      if (entries.length !== 1 || invalidated.has(name) || d.type !== 'preproc_def' || d.parent?.type !== 'translation_unit' || d.endIndex > fn.startIndex) continue;
      const raw = (field(d, 'value')?.text ?? '').trim();
      // Match the literal before trailing comments: // and /* inside a filename are data.
      const literal = raw.match(/^("(?:[^"\\\r\n]|\\(?:[abfnrtv\\'"?]|[0-7]{1,3}|x[0-9a-fA-F]+))*")\s*(?:(?:\/\*[\s\S]*?\*\/|\/\/[^\r\n]*)\s*)*$/);
      if (literal) { strings.set(name, literal[1]); continue; }
      let value = (field(d, 'value')?.text ?? '').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').trim();
      while (value.startsWith('(') && value.endsWith(')')) value = value.slice(1, -1).trim();
      // No expression evaluation, suffix/type inference, octal ambiguity, or macro recursion.
      if (!/^(?:0|[1-9][0-9]*)$/.test(value)) continue;
      const numeric = Number(value);
      if (Number.isSafeInteger(numeric) && numeric <= 2147483647) result.set(name, numeric);
    }
    return { numbers: result, strings };
  };
  for (const n of children(root)) {
    if (n.type === 'function_definition') {
      const name = functionName(n), body = field(n, 'body');
      if (body) {
        const constants = constantsBefore(n);
        pages.push(new Builder(name, diagnostics, functions, macros, headers, span(body), constants.numbers, constants.strings).build(body));
      }
    } else if (!['comment', 'preproc_include', 'preproc_def', 'preproc_function_def', 'declaration', 'type_definition', 'struct_specifier', 'enum_specifier'].includes(n.type)) {
      const builder = new Builder('未解決の領域', diagnostics, functions, macros, headers, WIDTH);
      const start = builder.add('terminal', '開始', 120, 40);
      builder.unknown(n, 120, 168, [{ id: start.id }], '関数またはコンパイル条件を確定できない領域です。展開済みのCコードにして再変換してください。');
      builder.end.y = 320;
      pages.push({ name: builder.name, nodes: builder.nodes, edges: builder.edges, width: 440, height: 440 });
    }
  }
  if (!pages.length) throw new Error('関数が見つかりません。mainなど、関数本体を含むCコードを入力してください。');
  return { pages, diagnostics, source };
}
