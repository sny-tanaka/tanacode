import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// ワークフローの agent() に agentType と schema の両方があるときの、エージェント定義の上書き（--agents）。
// --json-schema は StructuredOutput のツールを足すが、定義に tools の一覧があると、そのツールも一覧で外される（2.1.336 で実測。
// --allowedTools・--tools では戻らない）。同じ名前の定義を、tools に StructuredOutput を足して --agents で渡すと使える。
// 読むのは、その名前の定義のファイルだけ（プロジェクトの .claude/agents → プロファイルの agents。Claude Code と同じく、プロジェクトが先）。
// 見つからない（プラグイン・組み込みの定義など）・tools の一覧が無いときは上書きしない（そのままで StructuredOutput が使える）

export const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput';

type Frontmatter = Record<string, string>;

// --agents に渡す定義（Claude Code の --agents の形）
export type AgentOverride = Record<string, { description: string; prompt: string; model?: string; effort?: string; tools?: string[]; disallowedTools?: string[] }>;

export function structuredAgentOverride(name: string, dirs: string[]): AgentOverride | null {
  for (const dir of dirs) {
    const found = findDefinition(dir, name);
    if (!found) continue;
    const { front, body } = found;
    const tools = listOf(front.tools);
    // 一覧が無ければ、全部のツール（StructuredOutput も）が使えるので、上書きしない
    if (!tools) return null;
    if (tools.includes(STRUCTURED_OUTPUT_TOOL)) return null;
    const disallowed = listOf(front.disallowedTools);
    return {
      [name]: {
        description: front.description ?? name,
        prompt: body,
        ...(front.model ? { model: front.model } : {}),
        ...(front.effort ? { effort: front.effort } : {}),
        tools: [...tools, STRUCTURED_OUTPUT_TOOL],
        ...(disallowed ? { disallowedTools: disallowed } : {}),
      },
    };
  }
  return null;
}

function findDefinition(dir: string, name: string): { front: Frontmatter; body: string } | null {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.md'));
  } catch {
    return null;
  }
  // ファイル名がその名前のものを先に見る（多くはそう置かれている）
  files.sort((a, b) => Number(b === `${name}.md`) - Number(a === `${name}.md`));
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(join(dir, file), 'utf8');
    } catch {
      continue;
    }
    const parsed = parseDefinition(text);
    if (parsed && parsed.front.name === name) return parsed;
  }
  return null;
}

// --- で囲んだ頭書き（key: value の 1 行ずつ）と本文。読めなければ null
export function parseDefinition(text: string): { front: Frontmatter; body: string } | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return null;
  const front: Frontmatter = {};
  for (const line of match[1].split(/\r?\n/)) {
    const m = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (m) front[m[1]] = unquote(m[2].trim());
  }
  return { front, body: match[2].trim() };
}

function unquote(value: string): string {
  return /^(['"]).*\1$/.test(value) ? value.slice(1, -1) : value;
}

// 「Read, Bash」「[Read, Bash]」の一覧。空・無ければ null
function listOf(value: string | undefined): string[] | null {
  if (value === undefined) return null;
  const items = value
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((s) => unquote(s.trim()))
    .filter(Boolean);
  return items.length > 0 ? items : null;
}
