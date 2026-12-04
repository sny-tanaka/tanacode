// Claude Code が statusLine のコマンドに渡す JSON から読み取ったもの（応答のたびに更新される）

export type RateLimit = { percent: number; resetsAt: number | null };

export type StatusLineInfo = {
  model: { id: string; name: string } | null;
  // 今のエフォート（low・high など）。渡してこない Claude Code では null
  effort: string | null;
  version: string | null;
  context: { size: number; usedPercent: number; tokens: number } | null;
  // 最後に分かったコンテキストの上限（context.size）。/clear で context が分からなくなっても残し、会話ログの量から割合を見積もるのに使う。
  // Claude Code 2.1.334 から、上限はモデルだけでは決まらない（get_context_usage が 40 万などの autoWindow を返す）ため。モデルが変わったら捨てる
  contextLimit?: number;
  rateLimits: { fiveHour: RateLimit | null; sevenDay: RateLimit | null } | null;
  costUsd: number | null;
  // 今の会話の会話ログ。/clear で新しい会話になると変わる
  transcriptPath: string | null;
  updatedAt: number;
  // rateLimits を受け取った時刻（チャットでは、ほかの値が変わったときにも前の rateLimits を送り直すため）。無ければ updatedAt
  rateLimitsAt?: number;
};
