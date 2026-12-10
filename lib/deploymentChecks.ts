/**
 * Checks over the deployment files themselves.
 *
 * These exist because the dangerous mistakes in a compose file are invisible in
 * review and expensive in production: a `ports:` line on Judge0 publishes a
 * sandbox that runs arbitrary student code to the internet, a `ports:` line on
 * Mongo publishes the database, and a bind mount where a named volume should be
 * loses the data on the next `docker compose down -v`.
 *
 * Pure text in, findings out: no Docker, no YAML dependency. The parser handles
 * only the subset of YAML a compose file written by this repo uses (two-space
 * indentation, no flow mappings, no anchors), which is enough to assert the
 * things that must never regress, and it reports a shape it cannot read rather
 * than guessing.
 */

export interface ComposeService {
  name: string;
  image: string | null;
  build: string | null;
  /** Host-published ports, as written (e.g. "80:80", "127.0.0.1:8001:8001"). */
  ports: string[];
  networks: string[];
  volumes: string[];
  privileged: boolean;
}

export interface ComposeFile {
  services: Record<string, ComposeService>;
  /** Network name → whether it is declared `internal: true` (no egress). */
  networks: Record<string, { internal: boolean }>;
  /** Top-level named volumes. */
  volumes: string[];
}

const SERVICE_KEYS = new Set(['image', 'build', 'ports', 'networks', 'volumes', 'privileged']);

function indentOf(line: string): number {
  return line.length - line.replace(/^ +/, '').length;
}

function isListItem(line: string): boolean {
  return line.trim().startsWith('- ');
}

function listValue(line: string): string {
  return line.trim().slice(2).trim().replace(/^["']|["']$/g, '');
}

/**
 * Read a compose file's services, networks and named volumes.
 *
 * Only top-level `services:`, `networks:` and `volumes:` are read, and within a
 * service only the keys this repo's checks care about.
 */
export function parseComposeFile(text: string): ComposeFile {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));

  const file: ComposeFile = { services: {}, networks: {}, volumes: [] };
  let section: 'services' | 'networks' | 'volumes' | null = null;
  let service: ComposeService | null = null;
  let network: string | null = null;
  let listKey: keyof ComposeService | null = null;

  for (const line of lines) {
    const indent = indentOf(line);
    const trimmed = line.trim();

    if (indent === 0) {
      const name = trimmed.replace(/:$/, '');
      section = name === 'services' || name === 'networks' || name === 'volumes' ? name : null;
      service = null;
      network = null;
      listKey = null;
      continue;
    }

    if (section === null) continue;

    // A name at the section's own level: a service, a network or a volume.
    if (indent === 2 && trimmed.endsWith(':')) {
      const name = trimmed.replace(/:$/, '');
      listKey = null;
      if (section === 'services') {
        service = { name, image: null, build: null, ports: [], networks: [], volumes: [], privileged: false };
        file.services[name] = service;
      } else if (section === 'networks') {
        network = name;
        file.networks[name] = { internal: false };
      } else {
        file.volumes.push(name);
      }
      continue;
    }

    // `volumes:` and `networks:` sections also accept a bare `name:` with no body.
    if (indent === 2 && section === 'volumes') {
      file.volumes.push(trimmed.replace(/:$/, ''));
      continue;
    }

    if (section === 'networks' && network && indent >= 4) {
      if (/^internal:\s*true$/.test(trimmed)) file.networks[network].internal = true;
      continue;
    }

    if (section !== 'services' || !service) continue;

    if (indent === 4 && isListItem(line) && listKey) {
      const bucket = service[listKey];
      if (Array.isArray(bucket)) bucket.push(listValue(line));
      continue;
    }

    if (indent >= 6 && isListItem(line) && listKey) {
      const bucket = service[listKey];
      if (Array.isArray(bucket)) bucket.push(listValue(line));
      continue;
    }

    if (indent === 4) {
      const [rawKey, ...rest] = trimmed.split(':');
      const key = rawKey.trim();
      const value = rest.join(':').trim().replace(/^["']|["']$/g, '');
      listKey = null;
      if (!SERVICE_KEYS.has(key)) continue;

      if (key === 'image') service.image = value || null;
      else if (key === 'build') service.build = value || null;
      else if (key === 'privileged') service.privileged = value === 'true';
      else if (value === '') listKey = key as keyof ComposeService;
      continue;
    }
  }

  return file;
}

/** The host port a `ports:` entry publishes, or null when it publishes none. */
export function publishedHostPort(entry: string): string | null {
  const parts = entry.split(':');
  if (parts.length === 1) return parts[0] || null; // "8001" publishes on every interface
  if (parts.length === 2) return parts[0] || null; // "80:80"
  return parts[1] || null; // "127.0.0.1:8001:8001"
}

/**
 * Services that publish a host port although they are not supposed to.
 * Everything behind the reverse proxy — the database, the graph, the queue and
 * above all Judge0, which runs student code — must be reachable only from
 * inside the compose network.
 */
export function publicPortOffenders(file: ComposeFile, allowed: string[]): string[] {
  const permitted = new Set(allowed);
  return Object.values(file.services)
    .filter((service) => !permitted.has(service.name) && service.ports.length > 0)
    .map((service) => service.name)
    .sort();
}

/** Services that name a network the file never declares. */
export function undeclaredNetworks(file: ComposeFile): string[] {
  const declared = new Set(Object.keys(file.networks));
  const missing = new Set<string>();
  for (const service of Object.values(file.services)) {
    for (const name of service.networks) if (!declared.has(name)) missing.add(`${service.name}:${name}`);
  }
  return [...missing].sort();
}

/**
 * Data directories mounted somewhere other than a declared named volume. A bind
 * mount or an anonymous volume for Mongo or Neo4j is how a pilot loses its data.
 */
export function unnamedDataVolumes(file: ComposeFile, services: string[]): string[] {
  const named = new Set(file.volumes);
  const offenders: string[] = [];
  for (const name of services) {
    const service = file.services[name];
    if (!service) {
      offenders.push(`${name}:missing`);
      continue;
    }
    const persisted = service.volumes.filter((entry) => entry.includes(':'));
    if (persisted.length === 0) offenders.push(`${name}:no-volume`);
    for (const entry of persisted) {
      const source = entry.split(':')[0];
      if (!named.has(source)) offenders.push(`${name}:${source}`);
    }
  }
  return offenders;
}

/** Variable names a text references as `${NAME}` or `${NAME:-default}`. */
export function referencedVariables(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(/\$\{([A-Z0-9_]+)(?::-[^}]*)?\}/g)) names.add(match[1]);
  return [...names].sort();
}

/** Variable names an env template declares, whether or not they carry a value. */
export function declaredVariables(text: string): string[] {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=/.exec(line.trim());
    if (match) names.add(match[1]);
  }
  return [...names].sort();
}

/** Variables the deployment needs that the template never mentions. */
export function missingFromEnvExample(exampleText: string, needed: string[]): string[] {
  const declared = new Set(declaredVariables(exampleText));
  return needed.filter((name) => !declared.has(name)).sort();
}

/**
 * Lines of an env template that carry a value where the name says secret. The
 * template is committed, so a filled-in secret there is a leaked secret. Only
 * the name is reported, never the value.
 */
export function filledSecrets(exampleText: string): string[] {
  const secretish = /(KEY|SECRET|PASSWORD|TOKEN|URI|DSN|CREDENTIAL)$/;
  const filled: string[] = [];
  for (const line of exampleText.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!match) continue;
    const [, name, value] = match;
    if (value.trim() !== '' && secretish.test(name)) filled.push(name);
  }
  return filled.sort();
}
