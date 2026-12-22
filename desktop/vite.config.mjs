import { defineConfig } from 'vite';
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react(), {
            name: 'bundle-offline-vision',
            apply: 'build',
            writeBundle() {
                const src = 'node_modules/@mediapipe/tasks-vision/wasm';
                mkdirSync('dist/vision', { recursive: true });
                for (const file of readdirSync(src).filter(f => f.startsWith('vision_wasm')))
                    copyFileSync(src + '/' + file, 'dist/vision/' + file);
                copyFileSync('../models/pose_landmarker_lite.task', 'dist/vision/pose.task');
            }
        }] });
