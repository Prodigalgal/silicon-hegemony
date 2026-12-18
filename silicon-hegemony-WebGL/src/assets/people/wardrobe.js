import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';

// Silhouettes are selected by the unit's own era, including older equipment still in service.
const wardrobe = {
    [R.RIFLEMAN]: ['wrap', 'bronze', 'kepi', 'helmet', 'visor'],
    [R.MG_TROOPER]: ['wrap', 'coif', 'steel', 'earguard', 'visor'],
    [R.PIONEER]: ['fur', 'leather', 'wide', 'sun', 'hood'],
    [R.CAPTAIN]: ['feather', 'crest', 'officer', 'beret', 'officer'],
    [R.WORKER]: ['wrap', 'leather', 'flat', 'hardhat', 'hardhat'],
    [R.CIVILIAN]: ['hair', 'straw', 'wide', 'hair', 'band'],
    [R.MILITIA]: ['band', 'coif', 'flat', 'cap', 'cap'],
    [R.ARCHER]: ['hood', 'hood', 'wide', 'sun', 'optics'],
    [R.ROCKET_TROOPER]: ['band', 'bronze', 'steel', 'helmet', 'earguard'],
    [R.VANGUARD]: ['fur', 'crest', 'steel', 'earguard', 'visor'],
    [R.ZOMBIE]: ['ragged', 'ragged', 'ragged', 'ragged', 'ragged'],
    [R.MEDIC]: ['wrap', 'coif', 'cap', 'helmet', 'visor'],
    [R.REPAIR_TECHNICIAN]: ['leather', 'leather', 'flat', 'hardhat', 'optics'],
};

const skin = [0xc58358, 0xf0be90, 0xb87a58, 0xd8a47b, 0x976046, 0xe6aa7a];
const natural = [0x745039, 0x563e2c, 0x514534, 0x344452, 0x223343];
const textile = [0xb9885b, 0x9c5344, 0x715849, 0x495763, 0x2e5664];
const metal = [0xd2b38b, 0xd59c48, 0xa39574, 0x92a7ae, 0x84ebef];

const hats = new Set(Object.values(wardrobe).flat());
const palette = new Set(['skin', 'hair', 'helmet', 'trousers', 'metal', 'leather', 'boot', 'trim', 'sleeve']);

export function validateWardrobe(values) {
    for (const [key, value] of Object.entries(values)) {
        const valid = key === 'hat' ? hats.has(value) : palette.has(key)
            && Number.isInteger(value) && value >= 0 && value <= 0xffffff;
        if (!valid) throw new RangeError(`Invalid costume value "${key}"`);
    }
}

export function humanWardrobe(role, era) {
    const hat = wardrobe[role][era];
    const undead = role === R.ZOMBIE;
    const worker = role === R.WORKER;
    const civilian = role === R.CIVILIAN;
    const technical = role === R.REPAIR_TECHNICIAN;
    const heavy = role === R.VANGUARD || role === R.MG_TROOPER || role === R.ROCKET_TROOPER;
    const leather = era < 2 ? 0x6f4129 : era === 2 ? 0x674c39 : 0x344253;
    const trousers = undead ? 0x444937 : civilian ? [0x634331, 0x966b4a, 0x4f5a58, 0x3e546b, 0x485c70][era]
        : worker || technical ? [0x664a34, 0x735539, 0x344551, 0x233d56, 0x323e51][era] : natural[era];
    const helmet = role === R.MEDIC ? 0xe4ebe6 : worker && era > 1 ? 0xf2b835 : technical && era > 1 ? 0xdd792b
        : role === R.CAPTAIN ? (era < 2 ? 0xad753b : 0x713844) : hat === 'bronze' ? 0xb88749
            : hat === 'straw' ? 0xd5b068 : hat === 'steel' ? 0x5d6967 : textile[era];
    return { role, era, hat, helmet, leather, trousers, metal: metal[era], civilian, worker, undead, technical, heavy,
        skin: undead ? 0x8baf63 : skin[(role * 5 + era * 2) % skin.length],
        hair: undead ? 0x404537 : [0x392923, 0x553728, 0x402f28, 0x633d29][role % 4],
        boot: era < 2 ? 0x4d3427 : 0x242b34, sleeve: worker || civilian ? 0xd9d1b6 : leather,
        trim: role === R.CAPTAIN ? 0xf0c361 : role === R.MEDIC ? 0x27b6a8 : metal[era],
        halfShoulder: heavy ? 0.242 : civilian || undead ? 0.202 : worker || technical ? 0.226 : 0.218 };
}
