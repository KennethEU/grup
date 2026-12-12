
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, constants as zlibConstants } from 'node:zlib'
import { join, resolve } from 'node:path'

// gzip-udgaver af de store JS/CSS-filer, lagt ved siden af de rå
// (index-XXXX.js → index-XXXX.js.gz). Nginx på serveren sender dem selv
// (`gzip_static on`), når browseren tager imod gzip — ellers den rå fil.
//
// HVORFOR gzip og ikke brotli (24/11 2026, da grup.dk flyttede ud af
// dida.dk): Nginx på serveren har ikke brotli-modulet, men gzip_static er
// indbygget. Brotli sparede ~35 KB ved første besøg; derefter ligger filerne
// i browserens cache for evigt (hash i filnavnet).
//
// Pakningen sker HER ved bygget på højeste niveau, så serveren ikke skal
// pakke de store filer, hver gang de hentes.
//
// Kun filer over MIN_BYTES: på de små sparer pakningen næsten intet, og hver
// fil er en fil mere i git og i uploaden. Nginx pakker de små undervejs.
const MIN_BYTES = 10_000

//
// Mappen tages fra Vites egen opsætning (build.outDir), ikke skrevet ind her:
// `vite build --outDir X` lagde før de rå filer i X, men pakkede (og
// overskrev de pakkede filer i) den faste mappe — og X fik ingen.
function precompressAssets() {
    let outDir
    return {
        name: 'precompress-assets',
        apply: 'build',
        configResolved(config) {
            outDir = resolve(config.root, config.build.outDir)
        },
        closeBundle() {
            const dir = join(outDir, 'assets')
            let names
            try { names = readdirSync(dir) } catch { return }
            for (const name of names) {
                if (!/\.(js|css)$/.test(name)) continue
                const raw = readFileSync(join(dir, name))
                if (raw.length < MIN_BYTES) continue
                const gz = gzipSync(raw, { level: zlibConstants.Z_BEST_COMPRESSION })
                writeFileSync(join(dir, name + '.gz'), gz)
            }
        }
    }
}

export default defineConfig({
    plugins: [
        vue(),
        precompressAssets(),
    ],
    base: './', // Use relative paths for assets so it can sit in any subdirectory
    // Root of the project is where Vite expects to find index.html
    root: '.',
    publicDir: 'public',
    server: {
        port: 3000,
        // Åbner ikke browseren af sig selv (Kenneths valg 2/11 2026): hver
        // testkørsel og hver genstart gav ellers et nyt vindue. Åbn selv
        // http://localhost:3000, eller start med `npm run dev -- --open`.
        open: false
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        target: 'esnext',
        // HVILKE BROWSERE STILARKET SKRIVES TIL. Uden et mål går minifieren
        // (Lightning CSS) ud fra den nyeste browser og skriver KILDEN om til
        // det kortest mulige: `@media (max-width: 640px)` blev til
        // `(width<=640px)`, som Safari først forstår fra 16.4 — så ALLE
        // Grupper's medieforespørgsler var væk i Safari 15.4-16.3. Og den
        // lod `backdrop-filter` stå uden `-webkit-`, som Safari kræver helt
        // frem til 18, og `text-decoration: line-through 1px` samlet, som
        // ældre Safari ifølge Lightning CSS' browserdata ikke læser (så stod
        // fraværende elever uden streg). Med målet gør den det modsatte:
        // skriver om, så det virker dér.
        //
        // safari15.4 er samme gulv som JavaScriptet (docs/grupper.md,
        // "browserunderstøttelse") og den første Safari med oklch().
        // Chrome/Edge 111 og Firefox 113 er de første med oklch() — et lavere
        // tal ville få minifieren til at regne ALLE farver om til rgb.
        // Værn: built_css.test.js læser det byggede stilark.
        cssTarget: ['safari15.4', 'chrome111', 'firefox113', 'edge111'],
        // FILNAVNE UDEN "__". Hashen i et filnavn er som standard base64 og
        // kan derfor selv indeholde "_" — en bygning 11/11 2026 gav
        // `file-text-__dUWk4U.js`. Et FTP-filter på `__*` æder sådan en fil
        // (CLAUDE.md, "Filnavne med __"), og så mangler en del af programmet.
        // base36 er kun a-z og 0-9. Værn: built_files.test.js.
        rolldownOptions: { output: { hashCharacters: 'base36' } }
    },
    // KUN UDVIKLINGSSERVEREN. Eksporten henter jszip og file-saver med
    // import() (ExportSection.vue). Vite opdagede dem først, når siden blev
    // åbnet første gang, pakkede dem og genindlæste siden. En e2e-test, der
    // stod midt i "Opret klasse", hang så i 30 sek. De første test efter
    // hver frisk Vite (fx i en ren kopi) fejlede derfor og gik igennem ved
    // andet forsøg (356. gennemsyn). Med dem her pakkes de, før Vite svarer.
    // Bygget til dist/ er uændret.
    optimizeDeps: {
        include: ['jszip', 'file-saver'],
    },
    // Motorens to tråde (engine-worker og worker) bygges for sig og skal
    // have samme hash-alfabet.
    worker: {
        rolldownOptions: { output: { hashCharacters: 'base36' } }
    },
})
