/**
 * 复制为 local-defaults.js 后填写本机密钥（local-defaults.js 已 gitignore）。
 * chatDefaultsRevision 调高后，会盖掉扩展里已经保存的旧对话模型，直到在设置里另存。
 */
export const LOCAL_DEFAULTS = {
  chatDefaultsRevision: 1,
  providerId: "deepseek",
  apiKey: "",
  model: "deepseek-flash",
  asrApiKey: "",
  asrResourceId: "volc.seedasr.auc",
  asrAutoOnExtract: true,
};
