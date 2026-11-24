import { createReadStream, existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

// Det byggede program (dist/), som testene serverer med en lille Express-server.
export const BUILD = resolve(import.meta.dirname, '..', 'dist');

const TYPES: Record<string, string> = {
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
};

/**
 * Gør som Nginx på serveren (`gzip_static on`): tager browseren imod gzip, og
 * ligger der en .gz-fil ved siden af den rå fil, sendes den pakkede fil.
 * Ellers går forespørgslen videre (til express.static).
 */
export function gzipStatic(dir: string) {
    return (req: any, res: any, next: any) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) return next();
        const type = TYPES[extname(req.path)];
        if (!type) return next();
        const file = join(dir, decodeURIComponent(req.path)) + '.gz';
        if (!file.startsWith(dir) || !existsSync(file)) return next();
        res.setHeader('Content-Type', type);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        if (req.method === 'HEAD') return res.end();
        createReadStream(file).pipe(res);
    };
}
