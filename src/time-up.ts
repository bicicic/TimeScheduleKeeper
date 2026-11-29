/** 表示中の実績を識別し、同じセッションの残り時間がゼロになった瞬間だけ通知する。 */
export interface CountdownSnapshot {
  sessionKey: string | null;
  remaining: number | null;
  active: boolean;
}

export function shouldNotifyTimeUp(
  previous: CountdownSnapshot | null,
  current: CountdownSnapshot,
): boolean {
  return Boolean(
    previous?.active &&
    current.active &&
    current.sessionKey !== null &&
    previous.sessionKey === current.sessionKey &&
    previous.remaining !== null &&
    previous.remaining > 0 &&
    current.remaining === 0,
  );
}
