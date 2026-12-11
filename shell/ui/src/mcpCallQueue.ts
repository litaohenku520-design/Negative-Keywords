type McpAppLike = {
  callServerTool: (request: any, options?: { timeout?: number }) => Promise<any>;
};

type QueueOptions = {
  shouldRun?: () => boolean;
  timeoutMs?: number;
};

const callTails = new WeakMap<object, Promise<void>>();
const RETRY_DELAYS_MS = [180, 420, 900];

function errorText(value: any): string {
  const blocks = Array.isArray(value?.content)
    ? value.content.map((item: any) => item?.text || '').join(' ')
    : '';
  return `${value?.message || ''} ${value?.error?.message || ''} ${blocks}`.toLowerCase();
}

function isConcurrencyLimit(value: any): boolean {
  const text = errorText(value);
  return text.includes('too many concurrent tool calls')
    || (text.includes('-32603') && text.includes('concurrent tool calls'));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** Serialize calls made through one Discover amzn MCP app session. */
export function callServerToolQueued(
  app: McpAppLike,
  request: any,
  { shouldRun = () => true, timeoutMs }: QueueOptions = {},
): Promise<any | null> {
  const previous = callTails.get(app as object) || Promise.resolve();
  const current = previous.catch(() => undefined).then(async () => {
    if (!shouldRun()) return null;
    const reqOptions = timeoutMs && timeoutMs > 0 ? { timeout: timeoutMs } : undefined;

    for (let attempt = 0; ; attempt += 1) {
      if (!shouldRun()) return null;
      try {
        const response = await app.callServerTool(request, reqOptions);
        if (!isConcurrencyLimit(response) || attempt >= RETRY_DELAYS_MS.length) return response;
        await delay(RETRY_DELAYS_MS[attempt]);
      } catch (error) {
        if (!isConcurrencyLimit(error) || attempt >= RETRY_DELAYS_MS.length) throw error;
        await delay(RETRY_DELAYS_MS[attempt]);
      }
    }
  });

  callTails.set(app as object, current.then(() => undefined, () => undefined));
  return current;
}
