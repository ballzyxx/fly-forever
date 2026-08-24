'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'manifest.json');
const FILE_ENTRIES = [
    "config-default.json",
    "index.js",
    "mod.json",
    "module.json",
    "Readme.md",
    "settings_migrator.js"
];
const DEFS = {
    "C_PLAYER_FLYING_LOCATION": 4,
    "C_PLAYER_LOCATION": 5,
    "C_PRESS_SKILL": 4,
    "C_START_SKILL": 7,
    "C_UNMOUNT_VEHICLE": 1,
    "C_UPDATE_REACTION_POS": 1,
    "S_CANT_FLY_ANYMORE": 1,
    "S_LOAD_TOPO": 3,
    "S_MOUNT_VEHICLE": 2,
    "S_PLAYER_CHANGE_FLIGHT_ENERGY": 1,
    "S_PLAYER_STAT_UPDATE": "*",
    "S_SHORTCUT_CHANGE": 2,
    "S_SKILL_CATEGORY": 3,
    "S_UNMOUNT_VEHICLE": 2,
    "S_USER_STATUS": 3
};

function sha256(filePath) {
    const raw = fs.readFileSync(filePath);
    const normalized = Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n'), 'utf8');
    return crypto.createHash('sha256').update(normalized).digest('hex');
}

const outFiles = {};
for (const entry of FILE_ENTRIES) {
    const rel = typeof entry === 'string' ? entry : entry.file;
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) throw new Error('Missing file: ' + rel);
    const hash = sha256(full);
    const key = rel.replace(/\\/g, '/');
    if (entry && typeof entry === 'object' && entry.overwrite === false) {
        outFiles[key] = { overwrite: false, hash };
    } else {
        outFiles[key] = hash;
    }
}

const payload = { files: outFiles };
if (DEFS) payload.defs = DEFS;
fs.writeFileSync(OUT, JSON.stringify(payload, null, 4).replace(/\r\n/g, '\n') + '\n');
console.log('Wrote manifest.json (' + Object.keys(outFiles).length + ' files)');
