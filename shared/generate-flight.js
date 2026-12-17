/**
 * 分析生成跟「发起时的那一页」走。
 * 切到别的作品时，不能用上一条还在跑的任务把新页面的按钮锁死。
 */
export function createGenerateFlights() {
  let seq = 0;
  /** @type {Map<string, {id:number, pageKey:string, url:string, contentId:string}>} */
  const flights = new Map();

  return {
    start(pageKey, meta = {}) {
      const id = ++seq;
      const key = String(pageKey || "").trim() || `unknown:${id}`;
      const flight = {
        id,
        pageKey: key,
        url: meta.url || "",
        contentId: meta.contentId || "",
      };
      flights.set(key, flight);
      return flight;
    },
    isLocked(pageKey) {
      const key = String(pageKey || "").trim();
      return Boolean(key && flights.has(key));
    },
    /** 这条任务还没被同页的新任务替换，并且用户正停在它那一页。 */
    isCurrent(flight, pageKey) {
      if (!flight) return false;
      const current = flights.get(flight.pageKey);
      return current?.id === flight.id && flight.pageKey === String(pageKey || "");
    },
    finish(flight) {
      if (!flight) return false;
      const current = flights.get(flight.pageKey);
      if (current?.id !== flight.id) return false;
      flights.delete(flight.pageKey);
      return true;
    },
  };
}
