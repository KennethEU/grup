import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
    plugins: [vue()],
    test: {
        environment: 'happy-dom',
        globals: true,
        // Flere tests kører den rigtige motor. På en presset maskine var vitests
        // 5 sekunder for lidt, og de blev røde uden en fejl (624. gennemsyn).
        testTimeout: 30000,
        include: ['src/**/*.test.js'],
        setupFiles: ['src/__tests__/setup.js'],
    },
});
