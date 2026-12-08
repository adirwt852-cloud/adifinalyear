import fs from 'node:fs';
import path from 'node:path';

export interface SecurityConfig {
  allowedRoots: string[];
  graphflowUrl: string | null;
  disableGraphflow: boolean;
}

const BLOCKED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'coverage',
  '.turbo',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
  'target',
]);

const SENSITIVE_FILE_PATTERNS: RegExp[] = [
  /^\.env($|\.(?!example$|sample$|template$))/i,
  /\.(pem|key|p12|pfx|crt|cer|der|jks|keystore)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^\.npmrc$/i,
  /^\.pypirc$/i,
  /^\.netrc$/i,
  /^\.aws(\/|\\|$)/i,
  /(^|\/|\\)(secrets?|credentials?|service-account[^/\\]*|firebase-adminsdk[^/\\]*)\.(json|ya?ml|toml|ini|txt)$/i,
  /^\.git(\/|\\|$)/i,
];

const SECRET_VALUE_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /AIza[0-9A-Za-z_-]{20,}/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { pattern: /sk-[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_API_KEY]' },
  { pattern: /gh[pousr]_[A-Za-z0-9_]{20,}/g, replacement: '[REDACTED_GITHUB_TOKEN]' },
  { pattern: /xox[baprs]-[0-9A-Za-z-]{10,}/g, replacement: '[REDACTED_SLACK_TOKEN]' },
  { pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, replacement: '[REDACTED_PRIVATE_KEY]' },
  { pattern: /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, replacement: '$1[REDACTED_TOKEN]' },
  {
    pattern: /((?:API_KEY|SECRET|PASSWORD|PRIVATE_KEY|ACCESS_TOKEN|AUTH_TOKEN|DATABASE_URL)\s*[:=]\s*["']?)[^\s"'\n\r]{8,}/gi,
    replacement: '$1[REDACTED]',
  },
];

export function isSensitiveRelativePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/');
  if (segments.some((seg) => BLOCKED_DIR_NAMES.has(seg))) {
    return true;
  }
  const baseName = segments[segments.length - 1] || '';
  return SENSITIVE_FILE_PATTERNS.some((re) => re.test(baseName) || re.test(normalized));
}

export function isIgnoredDirectoryName(name: string): boolean {
  return BLOCKED_DIR_NAMES.has(name);
}

export function redactSensitiveText(text: string): string {
  let out = text;
  for (const { pattern, replacement } of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function resolveAllowedRoots(rawRoots: string[]): string[] {
  const candidates = rawRoots.length > 0 ? rawRoots : [process.cwd()];
  const resolved: string[] = [];

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const abs = path.resolve(trimmed);
    if (!fs.existsSync(abs)) {
      throw new Error(`Configured project root does not exist: ${trimmed}`);
    }
    const stat = fs.statSync(abs);
    if (!stat.isDirectory()) {
      throw new Error(`Configured project root must be a directory: ${trimmed}`);
    }
    const real = fs.realpathSync(abs);
    if (real === path.parse(real).root) {
      throw new Error('Refusing to allow filesystem root "/" as an analysis root for security.');
    }
    if (!resolved.includes(real)) {
      resolved.push(real);
    }
  }

  if (resolved.length === 0) {
    throw new Error('At least one valid allowed project root directory is required.');
  }

  return resolved;
}

export function isPathStrictlyInside(targetPath: string, baseDir: string): boolean {
  const normalizedBase = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  return targetPath === baseDir || targetPath.startsWith(normalizedBase);
}

export function resolveProjectRoot(requestedRoot: string | undefined, allowedRoots: string[]): string {
  if (!requestedRoot || !requestedRoot.trim()) {
    return allowedRoots[0];
  }

  const candidate = path.resolve(requestedRoot.trim());
  if (!fs.existsSync(candidate)) {
    throw new Error(`Project directory not found: ${requestedRoot}`);
  }
  const realCandidate = fs.realpathSync(candidate);
  if (!fs.statSync(realCandidate).isDirectory()) {
    throw new Error(`Project root must be a directory: ${requestedRoot}`);
  }

  const permitted = allowedRoots.some((root) => isPathStrictlyInside(realCandidate, root));
  if (!permitted) {
    throw new Error(
      `Access denied: "${requestedRoot}" is outside the explicitly configured allowed roots (${allowedRoots.join(', ')}).`,
    );
  }
  return realCandidate;
}

export function resolveSafeFileInsideRoot(projectRoot: string, relativeOrSubpath: string): { realPath: string; relativePath: string } {
  const realRoot = fs.realpathSync(projectRoot);
  const cleaned = relativeOrSubpath.trim();
  if (!cleaned) {
    throw new Error('File path cannot be empty.');
  }

  const candidate = path.isAbsolute(cleaned)
    ? path.resolve(cleaned)
    : path.resolve(realRoot, cleaned);

  if (!fs.existsSync(candidate)) {
    throw new Error(`File does not exist inside project root: ${relativeOrSubpath}`);
  }

  const realTarget = fs.realpathSync(candidate);
  if (!isPathStrictlyInside(realTarget, realRoot)) {
    throw new Error(`Access denied: "${relativeOrSubpath}" escapes the project root boundary.`);
  }

  if (!fs.statSync(realTarget).isFile()) {
    throw new Error(`Path is not a readable regular file: ${relativeOrSubpath}`);
  }

  const relPath = path.relative(realRoot, realTarget).replace(/\\/g, '/');
  if (isSensitiveRelativePath(relPath)) {
    throw new Error(`Access denied: "${relPath}" is blocked by read-only secret and artifact protection.`);
  }

  return { realPath: realTarget, relativePath: relPath };
}

export function validateLocalGraphflowUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid GraphFlow URL: ${rawUrl}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('GraphFlow URL must use http:// or https://.');
  }

  const host = parsed.hostname.toLowerCase();
  const allowedLocalHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  if (!allowedLocalHosts.has(host)) {
    throw new Error(
      `Refusing non-local GraphFlow URL "${rawUrl}". Only loopback addresses (localhost / 127.0.0.1) are permitted.`,
    );
  }

  return `${parsed.protocol}//${parsed.host}`;
}
