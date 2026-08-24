'use strict';

const DefaultSettings = {
    enabled: false,
    autoMount: false,
    delay: 0,
    speedMultiplier: 2.5,
    mounts: {}
};

module.exports = function MigrateSettings(from_ver, to_ver, settings) {
    if (from_ver === undefined) return { ...DefaultSettings, ...settings };
    if (from_ver === null) return { ...DefaultSettings };

    from_ver = Number(from_ver);
    to_ver = Number(to_ver);

    if (from_ver + 1 < to_ver) {
        settings = MigrateSettings(from_ver, from_ver + 1, settings);
        return MigrateSettings(from_ver + 1, to_ver, settings);
    }

    const oldSettings = settings || {};
    const merged = { ...DefaultSettings };
    for (const key of Object.keys(oldSettings)) {
        if (merged[key] !== undefined) merged[key] = oldSettings[key];
    }

    // Migrate old "currentMount" format to "mounts"
    if (oldSettings.currentMount && typeof oldSettings.currentMount === 'object') {
        merged.mounts = { ...merged.mounts, ...oldSettings.currentMount };
    }

    return merged;
};
