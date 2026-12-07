declare module '../archify/modules/code-analysis/bin/serve.mjs' {
  export function startAnalysisView(
    argv: string[],
    dependencies?: Record<string, any>
  ): Promise<{
    server: import('node:http').Server & { closeAllConnections?: () => void };
    url: string;
    token: string;
    delivered: string | null;
    baseline: string;
    out: string;
  }>;
}
