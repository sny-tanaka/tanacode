import * as all from './icons';
import type { IconComponent } from './icons';

// アイコンの一覧（意味ごと）。Storybook の「カタログ/アイコン」と、test/icons.test.ts が使う。
// 新しいアイコンは、ここに意味といっしょに足す（足し忘れは test/icons.test.ts が教える）
export type IconEntry = { name: string; meaning: string; Icon: IconComponent };
export type IconGroup = { title: string; items: IconEntry[] };

const item = (name: Extract<keyof typeof all, string>, meaning: string): IconEntry => ({ name, meaning, Icon: all[name] as IconComponent });

export const ICON_GROUPS: IconGroup[] = [
  {
    title: 'パネル（アクティビティバー）',
    items: [
      item('FilesIcon', 'エクスプローラー'),
      item('SearchIcon', '検索'),
      item('BranchIcon', 'ソース管理・今のブランチ'),
      item('TasksIcon', 'タスク'),
      item('ContextIcon', 'コンテキストの中身'),
      item('ChecklistIcon', 'チェックリスト'),
      item('McpIcon', 'セッションに登録されている MCP サーバー'),
    ],
  },
  {
    title: 'Git',
    items: [
      item('WorktreeIcon', 'worktree'),
      item('DefaultBranchIcon', '最新のデフォルトブランチへ切り替える'),
      item('FetchIcon', 'フェッチ'),
      item('PullIcon', 'プル'),
      item('PushIcon', 'プッシュ'),
      item('CommitIcon', 'コミット'),
      item('UndoIcon', '変更を破棄'),
      item('DiffIcon', '差分'),
      item('ColumnsIcon', '左右に並べる'),
      item('RowsIcon', '差分を 1 列にする'),
      item('ListViewIcon', '一覧で表示'),
      item('TreeViewIcon', 'ツリーで表示'),
    ],
  },
  {
    title: '操作',
    items: [
      item('CloseIcon', '閉じる・外す・取り消す'),
      item('AddIcon', '追加・ステージする'),
      item('MinusIcon', 'ステージから外す'),
      item('CopyIcon', '別のセッションへコピー'),
      item('TrashIcon', '削除'),
      item('ArchiveIcon', 'アーカイブ'),
      item('UnarchiveIcon', 'アーカイブから戻す'),
      item('ReloadIcon', '更新・再読み込み・もう一度・再起動'),
      item('StopIcon', '止める'),
      item('PlayIcon', '実行'),
      item('SendIcon', '送る'),
      item('ScheduleIcon', '時刻を指定して送る（予約）'),
      item('EditIcon', '書いたものを書き直す（編集）'),
      item('CompressIcon', '会話を圧縮'),
      item('OptimizedCompressIcon', '会話を消して、チェックリストから再開（最適化圧縮）'),
      item('RewindIcon', 'ここまで戻す'),
      item('ExternalLinkIcon', '別の場所で開く'),
      item('ExportIcon', '作業を書き出す'),
      item('ParentIcon', '親にする（TANACODE_PARENT.md を読ませる）'),
      item('MoreIcon', '収まらない操作をまとめたメニューを開く'),
      item('CodeIcon', '開発者ツール・ソース'),
      item('EyeIcon', 'プレビュー'),
      item('PointerIcon', 'ページの要素を選ぶ'),
      item('WalkthroughIcon', 'Claude にウォークスルーしてもらう'),
      item('TranslateIcon', '翻訳'),
    ],
  },
  {
    title: '向き',
    items: [
      item('ArrowUpIcon', '上へ・前のファイル'),
      item('ArrowDownIcon', '下へ・次のファイル・最新へ'),
      item('ArrowLeftIcon', '戻る'),
      item('ArrowRightIcon', '進む'),
      item('ChevronRightIcon', '展開・開く（開いたら 90 度回す）'),
      item('ChevronDownIcon', 'プルダウン'),
      item('DownloadIcon', '新しいバージョンをダウンロード'),
    ],
  },
  {
    title: '状態',
    items: [
      item('CheckIcon', '成功'),
      item('CheckCircleIcon', '完了・最新'),
      item('ErrorCircleIcon', '失敗'),
      item('InfoCircleIcon', '情報'),
      item('AlertCircleIcon', '注意'),
      item('ArrowUpCircleIcon', '新しいバージョンがある'),
      item('ArrowDownCircleIcon', '古いバージョン'),
      item('WarningIcon', '警告・エラーの件数'),
    ],
  },
  {
    title: 'もの',
    items: [
      item('FolderIcon', 'フォルダ'),
      item('FileIcon', 'ファイル'),
      item('GlobeIcon', 'ブラウザ'),
      item('ChatIcon', 'チャット（スマホの画面の下のタブ）'),
      item('TerminalIcon', 'ターミナル（下のパネル）'),
      item('MonitorIcon', 'Claude の画面'),
      item('FlowIcon', 'ワークフローの概要'),
      item('RemoteIcon', 'Remote Control'),
      item('AwayIcon', '離席モード'),
      item('BellIcon', '通知'),
      item('LogoutIcon', 'ログアウト（スマホの画面）'),
      item('LockIcon', 'ロック中'),
      item('UnlockIcon', 'ロックしていない'),
      item('PinIcon', '決定事項（消えない）'),
    ],
  },
];

export const ICON_ENTRIES: IconEntry[] = ICON_GROUPS.flatMap((g) => g.items);
