/** Checkers inspect source as data. Every path and identity is repository-relative. */
export type Context = {
  root: string;
  files: ReadonlySet<string>;
  read: (path: string) => string;
  full: boolean;
};

export type Finding = {
  subject: string;
  path: string;
  message: string;
  remedy: string;
  code?: string;
  owner?: string;
  advisory?: boolean;
};

export type Outcome = {
  kind: string;
  discovered: string[];
  registered: string[];
  findings: Finding[];
  limits?: string[];
  /** A dynamic consumer can exist even when a static scan has no match. */
  staleAdvisory?: boolean;
};

export type Checker = (ctx: Context) => Outcome[];
export type Mode = 'off' | 'warn' | 'block';
export type Policy = {
  kind: string;
  id: string;
  version: number;
  owner: string;
  reason: string;
  registry: string;
  mode: Mode;
  checker: string;
};
export type Exception = {
  policy: string;
  version: number;
  code: string;
  subject: string;
  path: string;
  owner: string;
  approver: string;
  reason: string;
  repair: string;
  expires: string;
};
export type Catalog = { policies: Policy[]; baseline: Exception[]; waivers: Exception[] };
