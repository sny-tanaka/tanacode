import { useEffect, useState } from 'react';
import { t } from '@shared/i18n';
import { CheckCircleIcon, IconButton } from '../icons';

// スマホの画面の「報告の無い完了も通知する」（引き出しの下の 1 行の、「通知を受け取る」の右。完了のアイコン）。Claude の報告（report_result）の無い「作業が完了しました」などの通知を
// 出すか。Mac の通知にも同じ設定が効く（main の 1 つの設定。Mac ではメニューバーで変える）。読み込むまでは出さない。
// 押したらすぐ画面に反映し、保存できなかったら元に戻す
export function PlainNoticesToggle() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void window.tanacode.notifications.plain().then(
      (value) => alive && setOn(value !== false),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, []);
  if (on === null) return null;
  const change = () => {
    const next = !on;
    setOn(next);
    void window.tanacode.notifications.setPlain(next).catch(() => setOn(!next));
  };
  return (
    <IconButton
      icon={CheckCircleIcon}
      className="remote-drawer-button"
      label={on ? t('mobile.push.plainOn') : t('mobile.push.plainOff')}
      tip={`${on ? t('mobile.push.plainOn') : t('mobile.push.plainOff')}\n${t('mobile.push.plainTip')}`}
      pressed={on}
      onClick={change}
    />
  );
}
