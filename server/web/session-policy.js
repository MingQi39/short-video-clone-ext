/** 只有服务端明确拒绝凭证时才丢掉网页登录态。断网、5xx 都留下本地会话。 */

export function isAuthFailure(error) {
  const status = Number(error?.status) || 0;
  return status === 401 || status === 403;
}
