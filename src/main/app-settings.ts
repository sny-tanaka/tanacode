import { AUTO_COMPACT_PERCENTS, DEFAULT_AUTO_COMPACT_PERCENT } from '@shared/optimized-compact';
import { AWAY_WAIT_MINUTES, DEFAULT_AWAY_WAIT_MINUTES } from '@shared/away-mode';
import { ARCHIVE_RETENTION_DAYS, DEFAULT_ARCHIVE_RETENTION_DAYS } from '@shared/archive-retention';
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isLanguageSetting, type LanguageSetting } from '@shared/i18n';
import { cleanLinks, type CredentialLink } from '@shared/credential-links';
import { customPromptsOf, type CustomPrompts } from '@shared/prompts';
import { toolPermissionsOf, type ToolPermission } from '@shared/tool-permissions';
import { DEFAULT_REMOTE_SETTINGS, remoteSettingsOf, type RemoteSettings } from '@shared/remote-settings';

// 登録した Claude Code の設定ファイル。覚えるのは名前とパスだけ（中身は預からない）
export type StoredSettingsFile = { id: string; name: string; path: string };

// アプリ全体の設定は、既定のプロファイルのファイル（userData/settings.json）だけを使う。足したプロファイルのファイル（profiles/<id>/settings.json）で使うのは、
// settingsFiles（登録した設定ファイル）だけ（index.ts の openProfile）
// notifications: macOS の通知を出すか /
// plainNotices: 報告（report_result）の無い完了の通知（「作業が完了しました」「コンテキストの最適化が完了しました」）も出すか。Mac とスマホの通知の両方に効く /
// updateCheck: GitHub の Releases で新しいバージョンが出たら通知するか /
// updateOnQuit: Homebrew で入れたとき、終了するときに新しいバージョンを入れるか /
// settingsFiles: セッションごとに選んで、標準の設定に重ねて起動する設定ファイル /
// browserControl: Claude にアプリ内ブラウザを操作させるか（起動する Claude Code に MCP サーバーを足すか）/
// browserHosts: アプリ内ブラウザで Claude に許す先（localhost などの既定に足すもの）/
// credentialLinks: サイトごとに控えた 1Password のアイテムのリンク（fill_credential。リンクだけで、秘密は控えない。shared/credential-links.ts）/
// sessionsControl: Claude にほかのセッションを扱わせるか（起動する Claude Code に、セッションの MCP サーバーを足すか）/
// sessionsStartConfirm: 前のバージョンの「セッションを始める前に許可を求める」（アプリ全体で 1 つ。既定のプロファイルの設定のファイルに置いた）。
//   オフだったら、start_session の許可に「常に許可」として引き継ぐ（index.ts の setUpToolPermissions）/
// toolPermissions: tanacode の MCP のツールごとの許可（アプリ全体で 1 つ。既定のプロファイルの設定のファイルに置く。ツールの ID → ask・allow。利用者が選んだツールだけ。無いツールは既定。shared/tool-permissions.ts）/
// parentAskRules: 子の許可の確認のうち、人の設定の ask の規則（permissions.ask）が出させたものも、親の Claude に許させるか（アプリ全体で 1 つ。
//   既定はオフ。Claude Code は、ask の規則の確認は人に出すものとしている）/
// checklistControl: Claude にチェックリストを扱わせるか（起動する Claude Code に、チェックリストの MCP サーバーを足すか）/
// walkthroughControl: Claude にウォークスルーさせるか（起動する Claude Code に、ウォークスルーの MCP サーバーを足すか）/
// terminalControl: Claude に人のターミナルを使わせるか（起動する Claude Code に、ターミナルの MCP サーバーを足すか）/
// autoCompactPercent: 最適化圧縮を自動で始める大きさ（コンテキストの割合。40・60・80）/
// awayWaitMinutes: 離席モードで、人に回った許可の確認・質問の答えを待つ時間（分。@shared/away-mode）/
// archiveRetentionDays: アーカイブしたセッションを、自動で一覧から削除するまでの日数（0 は削除しない。@shared/archive-retention）/
// usageLimitResume: 利用枠で止まったセッションに、枠が戻ったら続きを頼む予約を入れるか（usage-limit-resume.ts）/
// prompts: tanacode が人の代わりに Claude に送る文のうち、利用者が変えた欄（アプリ全体で 1 つ。既定のプロファイルの設定のファイルに置く。shared/prompts.ts）/
// language: 画面の言語（system は Mac の言語の設定に合わせる）/
// profilesMerged: 足したプロファイルの設定を、アプリ全体の設定に移し替えたか（mergeProfiles。一度だけ）/
// remote: 遠隔操作（スマホから）の待ち受けの設定（shared/remote-settings.ts）/
// remoteRegistrationsSeq: 遠隔操作で登録した端末の一覧（remote-registrations.ts）の通し番号の控え（巻き戻しを見つける）
type Values = {
  notifications: boolean;
  plainNotices: boolean;
  updateCheck: boolean;
  updateOnQuit: boolean;
  settingsFiles: StoredSettingsFile[];
  browserControl: boolean;
  browserHosts: string[];
  credentialLinks: CredentialLink[];
  sessionsControl: boolean;
  sessionsStartConfirm: boolean;
  toolPermissions: Record<string, ToolPermission>;
  parentAskRules: boolean;
  checklistControl: boolean;
  walkthroughControl: boolean;
  terminalControl: boolean;
  autoCompactPercent: number;
  awayWaitMinutes: number;
  archiveRetentionDays: number;
  usageLimitResume: boolean;
  prompts: CustomPrompts;
  language: LanguageSetting;
  profilesMerged: boolean;
  remote: RemoteSettings;
  remoteRegistrationsSeq: number;
};

// アプリ自身の設定（Claude Code の設定ではない）
export class AppSettings {
  private values: Values;

  constructor(private readonly file: string) {
    this.values = load(file);
  }

  notificationsEnabled(): boolean {
    return this.values.notifications;
  }

  setNotificationsEnabled(on: boolean): void {
    this.update({ notifications: on });
  }

  plainNoticesEnabled(): boolean {
    return this.values.plainNotices;
  }

  setPlainNoticesEnabled(on: boolean): void {
    this.update({ plainNotices: on });
  }

  updateCheckEnabled(): boolean {
    return this.values.updateCheck;
  }

  setUpdateCheckEnabled(on: boolean): void {
    this.update({ updateCheck: on });
  }

  updateOnQuitEnabled(): boolean {
    return this.values.updateOnQuit;
  }

  setUpdateOnQuitEnabled(on: boolean): void {
    this.update({ updateOnQuit: on });
  }

  settingsFiles(): StoredSettingsFile[] {
    return this.values.settingsFiles;
  }

  setSettingsFiles(files: StoredSettingsFile[]): void {
    this.update({ settingsFiles: files });
  }

  browserControlEnabled(): boolean {
    return this.values.browserControl;
  }

  setBrowserControlEnabled(on: boolean): void {
    this.update({ browserControl: on });
  }

  browserHosts(): string[] {
    return this.values.browserHosts;
  }

  credentialLinks(): CredentialLink[] {
    return this.values.credentialLinks;
  }

  setCredentialLinks(links: CredentialLink[]): void {
    this.update({ credentialLinks: cleanLinks(links) });
  }

  sessionsControlEnabled(): boolean {
    return this.values.sessionsControl;
  }

  setSessionsControlEnabled(on: boolean): void {
    this.update({ sessionsControl: on });
  }

  sessionsStartConfirmEnabled(): boolean {
    return this.values.sessionsStartConfirm;
  }

  setSessionsStartConfirmEnabled(on: boolean): void {
    this.update({ sessionsStartConfirm: on });
  }

  toolPermissions(): Record<string, ToolPermission> {
    return this.values.toolPermissions;
  }

  setToolPermissions(permissions: Record<string, ToolPermission>): void {
    this.update({ toolPermissions: toolPermissionsOf(permissions) });
  }

  parentAskRulesEnabled(): boolean {
    return this.values.parentAskRules;
  }

  setParentAskRulesEnabled(on: boolean): void {
    this.update({ parentAskRules: on });
  }

  checklistControlEnabled(): boolean {
    return this.values.checklistControl;
  }

  // 最適化圧縮を自動で始める大きさ（コンテキストの割合）
  autoCompactPercent(): number {
    return this.values.autoCompactPercent;
  }

  setAutoCompactPercent(percent: number): void {
    this.update({ autoCompactPercent: percent });
  }

  // 離席モードで答えを待つ時間（分）
  awayWaitMinutes(): number {
    return this.values.awayWaitMinutes;
  }

  setAwayWaitMinutes(minutes: number): void {
    this.update({ awayWaitMinutes: minutes });
  }

  // アーカイブを自動で削除するまでの日数（0 は削除しない）
  archiveRetentionDays(): number {
    return this.values.archiveRetentionDays;
  }

  setArchiveRetentionDays(days: number): void {
    this.update({ archiveRetentionDays: days });
  }

  setChecklistControlEnabled(on: boolean): void {
    this.update({ checklistControl: on });
  }

  walkthroughControlEnabled(): boolean {
    return this.values.walkthroughControl;
  }

  setWalkthroughControlEnabled(on: boolean): void {
    this.update({ walkthroughControl: on });
  }

  terminalControlEnabled(): boolean {
    return this.values.terminalControl;
  }

  setTerminalControlEnabled(on: boolean): void {
    this.update({ terminalControl: on });
  }

  remote(): RemoteSettings {
    return { ...this.values.remote };
  }

  setRemote(remote: RemoteSettings): void {
    this.update({ remote: { ...remote } });
  }

  remoteRegistrationsSeq(): number {
    return this.values.remoteRegistrationsSeq;
  }

  setRemoteRegistrationsSeq(seq: number): void {
    this.update({ remoteRegistrationsSeq: seq });
  }

  usageLimitResumeEnabled(): boolean {
    return this.values.usageLimitResume;
  }

  setUsageLimitResumeEnabled(on: boolean): void {
    this.update({ usageLimitResume: on });
  }

  // 利用者が変えた、Claude に送る文（無い欄は既定の文）
  prompts(): CustomPrompts {
    return this.values.prompts;
  }

  setPrompts(prompts: CustomPrompts): void {
    this.update({ prompts: customPromptsOf(prompts) });
  }

  setBrowserHosts(hosts: string[]): void {
    this.update({ browserHosts: hosts });
  }

  languageSetting(): LanguageSetting {
    return this.values.language;
  }

  setLanguageSetting(language: LanguageSetting): void {
    this.update({ language });
  }

  // 前のバージョンでは、足したプロファイルが、Claude に許す機能・許す先・Claude の自動の動きを、それぞれの設定のファイルに持っていた。
  // 今はアプリ全体の設定（既定のプロファイルのファイル）だけを使う。安全なほうに倒して引き継ぐ:
  // - Claude に許す機能と利用枠からの再開は、どれかのプロファイル（既定を含む）でオフならオフ（オフにしていた機能を、黙ってオンに戻さない）
  // - 許す先は、すべてのプロファイルのものを足す（どのプロファイルで許した先も、許したままにする）
  // - 自動で最適化圧縮する大きさと、離席モードで答えを待つ時間は、既定のプロファイルの値
  // 一度だけ動かす（あとで外した先を、また足さない）。足したプロファイルのファイルは消さない（登録した設定ファイルは、今もそこに置く）。
  // このファイルが壊れていたら、書き換える前に、元の中身を横（settings.json.broken-<時刻>）に控える（Claude に送る文や言語を取り戻せるように）。
  // 控えられなければ、移し替えずに投げる
  mergeProfiles(others: AppSettings[]): void {
    if (this.values.profilesMerged || others.length === 0) return;
    if (isBroken(this.file)) copyFileSync(this.file, `${this.file}.broken-${Date.now()}`);
    const merged: Partial<Values> = { profilesMerged: true };
    for (const key of OFF_WINS) merged[key] = this.values[key] && others.every((o) => o.values[key]);
    merged.browserHosts = [...new Set([...this.values.browserHosts, ...others.flatMap((o) => o.browserHosts())])];
    this.update(merged);
  }

  // 保存できなかったら、値を元に戻して例外を投げる（画面の表示と食い違わせない）
  private update(change: Partial<Values>): void {
    const before = this.values;
    this.values = { ...before, ...change };
    try {
      this.save();
    } catch (error) {
      this.values = before;
      throw error;
    }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, ...this.values }, null, 2));
    renameSync(tmp, this.file);
  }
}

// 移し替えで、どれかのプロファイルでオフならオフにする設定
const OFF_WINS = ['browserControl', 'sessionsControl', 'checklistControl', 'walkthroughControl', 'terminalControl', 'usageLimitResume'] as const;

// 設定のファイルがあるのに、設定として読めない（JSON でない・オブジェクトでない・読めない）か。無いだけなら壊れていない
function isBroken(file: string): boolean {
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof data !== 'object' || data === null || Array.isArray(data);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

// 無い・読めない値は、オン（通知は、この設定ができる前のバージョンと同じく出す）。設定ファイルと許す先は、無ければ無し。Claude に送る文は、無ければ既定の文。
// 言語は、無ければ Mac に合わせる
function load(file: string): Values {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as {
      notifications?: unknown;
      plainNotices?: unknown;
      updateCheck?: unknown;
      updateOnQuit?: unknown;
      settingsFiles?: unknown;
      browserControl?: unknown;
      browserHosts?: unknown;
      credentialLinks?: unknown;
      sessionsControl?: unknown;
      sessionsStartConfirm?: unknown;
      toolPermissions?: unknown;
      parentAskRules?: unknown;
      checklistControl?: unknown;
      walkthroughControl?: unknown;
      terminalControl?: unknown;
      autoCompactPercent?: unknown;
      awayWaitMinutes?: unknown;
      archiveRetentionDays?: unknown;
      usageLimitResume?: unknown;
      prompts?: unknown;
      language?: unknown;
      profilesMerged?: unknown;
      remote?: unknown;
      remoteRegistrationsSeq?: unknown;
    };
    return {
      notifications: data.notifications !== false,
      plainNotices: data.plainNotices !== false,
      updateCheck: data.updateCheck !== false,
      updateOnQuit: data.updateOnQuit !== false,
      settingsFiles: storedFiles(data.settingsFiles),
      browserControl: data.browserControl !== false,
      browserHosts: Array.isArray(data.browserHosts) ? data.browserHosts.filter((h): h is string => typeof h === 'string') : [],
      credentialLinks: cleanLinks(data.credentialLinks),
      sessionsControl: data.sessionsControl !== false,
      sessionsStartConfirm: data.sessionsStartConfirm !== false,
      toolPermissions: toolPermissionsOf(data.toolPermissions),
      parentAskRules: data.parentAskRules === true,
      checklistControl: data.checklistControl !== false,
      walkthroughControl: data.walkthroughControl !== false,
      terminalControl: data.terminalControl !== false,
      autoCompactPercent: (AUTO_COMPACT_PERCENTS as readonly unknown[]).includes(data.autoCompactPercent) ? (data.autoCompactPercent as number) : DEFAULT_AUTO_COMPACT_PERCENT,
      awayWaitMinutes: (AWAY_WAIT_MINUTES as readonly unknown[]).includes(data.awayWaitMinutes) ? (data.awayWaitMinutes as number) : DEFAULT_AWAY_WAIT_MINUTES,
      archiveRetentionDays: (ARCHIVE_RETENTION_DAYS as readonly unknown[]).includes(data.archiveRetentionDays) ? (data.archiveRetentionDays as number) : DEFAULT_ARCHIVE_RETENTION_DAYS,
      usageLimitResume: data.usageLimitResume !== false,
      prompts: customPromptsOf(data.prompts),
      language: isLanguageSetting(data.language) ? data.language : 'system',
      profilesMerged: data.profilesMerged === true,
      remote: remoteSettingsOf(data.remote),
      remoteRegistrationsSeq: typeof data.remoteRegistrationsSeq === 'number' && Number.isSafeInteger(data.remoteRegistrationsSeq) && data.remoteRegistrationsSeq >= 0 ? data.remoteRegistrationsSeq : 0,
    };
  } catch {
    return { notifications: true, plainNotices: true, updateCheck: true, updateOnQuit: true, settingsFiles: [], browserControl: true, browserHosts: [], credentialLinks: [], sessionsControl: true, sessionsStartConfirm: true, toolPermissions: {}, parentAskRules: false, checklistControl: true, walkthroughControl: true, terminalControl: true, autoCompactPercent: DEFAULT_AUTO_COMPACT_PERCENT, awayWaitMinutes: DEFAULT_AWAY_WAIT_MINUTES, archiveRetentionDays: DEFAULT_ARCHIVE_RETENTION_DAYS, usageLimitResume: true, prompts: {}, language: 'system', profilesMerged: false, remote: { ...DEFAULT_REMOTE_SETTINGS }, remoteRegistrationsSeq: 0 };
  }
}

function storedFiles(value: unknown): StoredSettingsFile[] {
  if (!Array.isArray(value)) return [];
  const files: StoredSettingsFile[] = [];
  for (const item of value as { id?: unknown; name?: unknown; path?: unknown }[]) {
    if (typeof item?.id === 'string' && typeof item.name === 'string' && typeof item.path === 'string') {
      files.push({ id: item.id, name: item.name, path: item.path });
    }
  }
  return files;
}
