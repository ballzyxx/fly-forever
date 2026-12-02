'use strict';

module.exports = function FlyForever(mod) {
    const SKILL_FLYING_DISMOUNT = 65000001;

    let enabled = false;
    let autoMount = false;
    let mounted = false;
    let flying = false;
    let outOfEnergy = false;
    let inCombat = false;
    let mountDisabled = false;
    let serverMounted = false;
    let dismountByUser = false;
    let mountSkill = -1;
    let remountTimer = null;
    let mountDelay = 0;
    let currentMount = 0;
    let location = { flying: false, pos: { x: 0, y: 0, z: 0 }, dir: 0 };
    let speedMultiplier = 1;
    let lastFlightMul = 1;
    let lastStat = null;
    let lastStatTime = 0;
    let applyingFlightSpeed = false;
    let lastGroundW = 0;          // C_PLAYER_FLYING_LOCATION has no facing angle, so keep the last ground one
    let mountPending = false;     // a mount request is on its way; do not send another every step
    let mountPendingTimer = null;

    // A cached stat packet older than this is not re-sent automatically:
    // it would put old HP/MP/run speed back on the client.
    const STAT_FRESH_MS = 5000;

    const skillObj = id => ({ reserved: 0, npc: false, type: 1, huntingZoneId: 0, id });

    // Load settings
    const settings = mod.settings;
    if (!settings.mounts) settings.mounts = {};
    if (typeof settings.delay !== 'number' || settings.delay < 0) settings.delay = 0;
    if (typeof settings.enabled !== 'boolean') settings.enabled = false;
    if (typeof settings.autoMount !== 'boolean') settings.autoMount = false;
    if (typeof settings.speedMultiplier !== 'number' || settings.speedMultiplier < 1) settings.speedMultiplier = 1;

    enabled = settings.enabled;
    autoMount = settings.autoMount;
    speedMultiplier = settings.speedMultiplier;
    mountDelay = settings.delay;
    try { if (typeof mod.saveSettings === 'function') mod.saveSettings(); } catch (_) {}

    const msg = text => mod.command.message(text);

    function getCharMount() {
        const name = mod.game.me && mod.game.me.name;
        if (!name) return 0;
        return settings.mounts[name] || 0;
    }

    function setCharMount(skill) {
        const name = mod.game.me && mod.game.me.name;
        if (!name) return;
        settings.mounts[name] = skill;
        currentMount = skill;
    }

    // Update currentMount on login
    mod.game.on('enter_game', () => {
        currentMount = getCharMount();
    });

    // --- Infinite flight energy (Client-Side Only Spoof) ---
    mod.hook('S_PLAYER_CHANGE_FLIGHT_ENERGY', 1, event => {
        if (!enabled) return;
        outOfEnergy = event.energy === 0;
        if (outOfEnergy) {
            event.energy = 1000;
            return true;
        }
    });

    mod.hook('S_CANT_FLY_ANYMORE', 1, () => {
        if (enabled) return false;
    });

    // Client fly speed comes from S_PLAYER_STAT_UPDATE.flightSpeedMul.
    // This patch's C_PLAYER_FLYING_LOCATION has no speed field, so writing
    // event.speed did nothing — that is why 5x never felt faster.
    mod.hook('S_PLAYER_STAT_UPDATE', '*', { order: -10000, filter: { fake: false } }, (event) => {
        lastStat = Object.assign({}, event);
        lastStatTime = Date.now();
        if (event.flightSpeedMul != null) lastFlightMul = Number(event.flightSpeedMul) || 1;
    });

    mod.hook('S_PLAYER_STAT_UPDATE', '*', { order: 100, filter: { fake: null } }, (event) => {
        if (applyingFlightSpeed) return;
        if (!enabled || speedMultiplier === 1) return;
        if (event.flightSpeedMul == null) return;
        event.flightSpeedMul = lastFlightMul * speedMultiplier;
        return true;
    });

    // force = the player asked for it (toggle / speed command). On take-off it is only
    // re-sent while the cached stats are fresh; otherwise the multiplier already went
    // onto the last real stat packet through the hook above.
    function applyFlightSpeed(force) {
        if (!lastStat || lastStat.flightSpeedMul == null) return;
        if (!force && Date.now() - lastStatTime > STAT_FRESH_MS) return;
        const pkt = Object.assign({}, lastStat);
        pkt.flightSpeedMul = (enabled && speedMultiplier !== 1)
            ? lastFlightMul * speedMultiplier
            : lastFlightMul;
        applyingFlightSpeed = true;
        try { mod.send('S_PLAYER_STAT_UPDATE', '*', pkt); } catch (_) {}
        applyingFlightSpeed = false;
    }

    // --- Take-off ---
    // Reads the client's real type at -20, before other mods (e.g. speedster at -10) rewrite it.
    mod.hook('C_PLAYER_FLYING_LOCATION', 4, { order: -20 }, event => {
        if (enabled && Number(event.type) === 5) applyFlightSpeed(false); // 5 = take off
    });

    // --- Track flying location ---
    mod.hook('C_PLAYER_FLYING_LOCATION', 4, event => {
        // This packet has no facing angle (event.w does not exist); use the last ground one.
        location = { flying: true, pos: event.loc, dir: lastGroundW };
    });

    // --- Track ground location ---
    mod.hook('C_PLAYER_LOCATION', 5, event => {
        location = { flying: false, pos: event.loc, dir: event.w };
        lastGroundW = event.w;
        flying = false;
    });

    // --- Auto-mount ---
    // Reads the client's real type at -20, before other mods (e.g. speedster at -10)
    // turn run/walk into type 2. Waits `delay` steps, then sends one mount request at a time.
    mod.hook('C_PLAYER_LOCATION', 5, { order: -20 }, event => {
        if (enabled && autoMount && !mounted && !mountPending && !inCombat && !mountDisabled) {
            if (event.type === 0 || event.type === 1) {
                if (mountDelay > 0) {
                    mountDelay--;
                    return;
                }
                doMount(event.loc, event.w);
            }
        }
    });

    // --- No fall damage (block fall-type in non-flying zones) ---
    // Runs at -20, before other mods (e.g. speedster at -10) rewrite movement types,
    // so only the client's real falls are blocked and their rewritten movement passes.
    mod.hook('C_PLAYER_LOCATION', 5, { order: -20 }, event => {
        if (!enabled) return;
        const zone = mod.game.me && mod.game.me.zone;
        if (zone && (zone < 10 || zone > 200)) {
            if (event.type === 2 || event.type === 10) {
                return false;
            }
        }
    });

    // --- Mount/unmount tracking ---
    mod.hook('S_MOUNT_VEHICLE', 2, event => {
        if (!mod.game.me.is(event.gameId)) return;
        mounted = true;
        flying = false;
        serverMounted = true;
        mountSkill = event.skill;
        mountPending = false;
        clearTimeout(mountPendingTimer);
    });

    mod.hook('S_UNMOUNT_VEHICLE', 2, { order: 10 }, event => {
        if (!mod.game.me.is(event.gameId)) return;

        serverMounted = false;

        if (!location.flying || dismountByUser) {
            // Normal dismount
            dismountByUser = false;
            mounted = false;
            flying = false;
            mountSkill = -1;
            mountDelay = settings.delay;
        } else if (enabled) {
            // Dismounted mid-air — try to remount
            clearTimeout(remountTimer);
            remountTimer = mod.setTimeout(() => { tryRemount(); }, 30);
            return false;
        } else {
            mounted = false;
            flying = false;
            mountSkill = -1;
        }
    });

    // --- Detect user-initiated dismount ---
    mod.hook('C_START_SKILL', 7, event => {
        if (event.skill.id === SKILL_FLYING_DISMOUNT || event.skill.id === mountSkill) {
            dismountByUser = true;
        }
    });

    // --- Flying state ---
    mod.hook('C_PLAYER_FLYING_LOCATION', 4, { order: 10 }, () => {
        flying = true;
    });

    // --- Combat tracking ---
    mod.hook('S_USER_STATUS', '*', event => {
        if (!mod.game.me.is(event.gameId)) return;
        inCombat = event.status === 1;
        if (inCombat) mountDelay = settings.delay;
    });

    // --- Mount disabled (global skill lock) ---
    mod.hook('S_SKILL_CATEGORY', 3, event => {
        if (event.category === 99999) {
            mountDisabled = !event.enabled;
        }
    });

    // --- Unmount when using a skill on ground ---
    mod.hook('C_START_SKILL', 7, { order: -999 }, () => {
        return quickUnmount();
    });

    mod.hook('C_PRESS_SKILL', 4, { order: -999 }, () => {
        return quickUnmount();
    });

    // Returns false to swallow the skill press after dismounting, otherwise nothing,
    // so skill packets this mod did not touch are not flagged as modified.
    function quickUnmount() {
        if (enabled && autoMount && mounted && !flying) {
            mod.toServer('C_UNMOUNT_VEHICLE', 1, {});
            mod.send('C_UPDATE_REACTION_POS', 1, {
                skill: skillObj(currentMount),
                loc: location.pos,
            });
            mod.toClient('S_UNMOUNT_VEHICLE', 2, {
                gameId: mod.game.me.gameId,
                skill: currentMount,
            });
            mounted = false;
            return false;
        }
    }

    function doMount(loc, w) {
        currentMount = getCharMount();
        if (!currentMount) {
            msg('No mount set. Use: /8 ff set (then mount up)');
            autoMount = false;
            settings.autoMount = false;
            return;
        }
        mountDelay = settings.delay;

        mod.toServer('C_START_SKILL', 7, startSkillPacket(currentMount, loc, w));

        // One request at a time; if the server never answers, allow a new try after 2 s.
        mountPending = true;
        clearTimeout(mountPendingTimer);
        mountPendingTimer = mod.setTimeout(() => { mountPending = false; }, 2000);
    }

    function startSkillPacket(skillId, loc, w) {
        return {
            skill: skillObj(skillId),
            w: w,
            loc: loc,
            dest: { x: 0, y: 0, z: 0 },
            unk: true,
            moving: false,
            continue: false,
            target: 0n,
            unk2: false,
        };
    }

    function tryRemount() {
        if (mountDisabled || inCombat || mountSkill === -1) {
            mod.send('S_UNMOUNT_VEHICLE', 2, {
                gameId: mod.game.me.gameId,
                skill: mountSkill > 0 ? mountSkill : 0,
            });
            mounted = false;
            mountSkill = -1;
            return;
        }

        mod.send('C_START_SKILL', 7, startSkillPacket(mountSkill, location.pos, location.dir));
        mod.send('C_UPDATE_REACTION_POS', 1, {
            skill: skillObj(mountSkill),
            loc: location.pos,
        });

        remountTimer = mod.setTimeout(() => {
            if (!serverMounted) {
                mod.send('S_UNMOUNT_VEHICLE', 2, {
                    gameId: mod.game.me.gameId,
                    skill: mountSkill > 0 ? mountSkill : 0,
                });
                mounted = false;
                mountSkill = -1;
            }
        }, 1000);
    }

    // --- Commands ---
    let settingMount = false;

    mod.hook('S_MOUNT_VEHICLE', 2, { order: 100 }, event => {
        if (!mod.game.me.is(event.gameId)) return;
        if (settingMount) {
            setCharMount(event.skill);
            settingMount = false;
            msg('Mount saved: ' + event.skill);
        }
    });

    mod.command.add('ff', (...args) => {
        const sub = args[0] && args[0].toLowerCase();

        if (!sub) {
            enabled = !enabled;
            settings.enabled = enabled;
            applyFlightSpeed(true);
            msg(`Fly Forever: ${enabled ? 'ON' : 'OFF'}${enabled && speedMultiplier !== 1 ? ` (${speedMultiplier}x fly)` : ''}`);
            return;
        }

        switch (sub) {
            case 'set':
                settingMount = !settingMount;
                msg(settingMount ? 'Mount your flying mount now to save it.' : 'Mount setting cancelled.');
                break;

            case 'auto':
                autoMount = !autoMount;
                settings.autoMount = autoMount;
                msg(`Auto-mount: ${autoMount ? 'ON' : 'OFF'}`);
                break;

            case 'delay': {
                const val = parseInt(args[1], 10);
                if (!Number.isFinite(val) || val < 0) {
                    msg(`Current delay: ${settings.delay}. Usage: /8 ff delay <number>`);
                    return;
                }
                settings.delay = val;
                mountDelay = val;
                msg(`Mount delay set to ${val}.`);
                break;
            }

            case 'speed': {
                const val = parseFloat(args[1]);
                if (!Number.isFinite(val) || val < 1 || val > 50) {
                    msg(`Current flight speed: ${speedMultiplier}x. Usage: /8 ff speed <1-50>`);
                    return;
                }
                settings.speedMultiplier = val;
                speedMultiplier = val;
                applyFlightSpeed(true);
                msg(`Flight speed set to ${val}x default. Take off once if it does not apply in the air.`);
                break;
            }

            case 'status':
                msg(`Fly Forever: ${enabled ? 'ON' : 'OFF'}`);
                msg(`Auto-mount: ${autoMount ? 'ON' : 'OFF'}`);
                msg(`Flight speed: ${speedMultiplier}x`);
                msg(`Delay: ${settings.delay}`);
                msg(`Mount: ${currentMount || 'not set'}`);
                break;

            default:
                msg('Commands:');
                msg('  /8 ff          — toggle on/off');
                msg('  /8 ff set      — set your flying mount');
                msg('  /8 ff auto     — toggle auto-mount on walk');
                msg('  /8 ff delay N  — steps before auto-mount');
                msg('  /8 ff speed N  — flight speed multiplier (1=default)');
                msg('  /8 ff status   — show current settings');
                break;
        }
    });

    this.destructor = () => {
        clearTimeout(remountTimer);
        clearTimeout(mountPendingTimer);
        mod.command.remove('ff');
    };
};
