import { PropKind, PuzzleKind, SecretKind } from './types';

export interface BiomeSecretSpec {
  kind: SecretKind;
  name: string;
  lore: string;
}

export type AtmosphereMode = 'majestic' | 'lightning' | 'psychedelic' | 'ultraviolet';

export interface BiomeSpec {
  index: number;
  name: string;
  subtitle: string;
  themeKind: 'earth_forest' | 'moon' | 'magical_planet_1' | 'magical_planet_2';
  atmosphereMode: AtmosphereMode;
  puzzleKind: PuzzleKind;
  skyZenith: string;
  skyHorizon: string;
  skyGround: string;
  auroraColor: string;
  fogColor: string;
  fogDensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sunColor: string;
  sunIntensity: number;
  rimColor: string;
  rimIntensity: number;
  groundBase: string;
  groundAccent: string;
  groundRidge: string;
  pathColor: string;
  waterColor: string;
  waterGlow: string;
  mistColor: string;
  beamColor: string;
  massiveProps: [PropKind, PropKind];
  smallProps: [PropKind, PropKind];
  propPool: PropKind[];
  foodNames: string[];
  foodColor: string;
  secrets: BiomeSecretSpec[];
  creature: {
    id: string;
    name: string;
    title: string;
    modelFile: string;
    spriteFile: string;
    portraitFile: string;
    accentColor: string;
    habitatHint: string;
    wisdomPool: string[];
  };
}

export const BIOMES: BiomeSpec[] = [
  {
    index: 0,
    name: 'Whispering Glade',
    subtitle: 'Enchanted Earth Forest',
    themeKind: 'earth_forest',
    atmosphereMode: 'majestic',
    puzzleKind: 'starlight_beacons',
    skyZenith: '#0f2c52',
    skyHorizon: '#6bb8a6',
    skyGround: '#1b3b2c',
    auroraColor: '#66cfc0',
    fogColor: '#366e64',
    fogDensity: 0.0026,
    hemiSky: '#cfe8df',
    hemiGround: '#2f5736',
    hemiIntensity: 1.48,
    sunColor: '#f2d399',
    sunIntensity: 2.35,
    rimColor: '#78cfc5',
    rimIntensity: 0.65,
    groundBase: '#30633b',
    groundAccent: '#58994d',
    groundRidge: '#879c60',
    pathColor: '#b5905e',
    waterColor: '#1b7a87',
    waterGlow: '#7ad4c8',
    mistColor: '#98d4c4',
    beamColor: '#a8e6dc',
    massiveProps: ['ancient_tree', 'moss_boulder'],
    smallProps: ['forest_mushroom', 'fern_bush'],
    propPool: ['ancient_tree', 'moss_boulder', 'forest_mushroom', 'fern_bush'],
    foodNames: ['Sunberry Cluster', 'Honeyed Mushroom', 'Dewdrop Fig'],
    foodColor: '#d97b2b',
    secrets: [
      {
        kind: 'golden_nectar',
        name: 'Gilded Acorn Charm',
        lore: 'A warm golden acorn humming with the oldest lullaby of the glade.',
      },
    ],
    creature: {
      id: 'fairy',
      name: 'Sylphie',
      title: 'Luminous Glade Fairy',
      modelFile: 'assets/models/creature_fairy.glb',
      spriteFile: 'assets/creatures/fairy.png',
      portraitFile: 'assets/bestiary/fairy.png',
      accentColor: '#76d8d4',
      habitatHint: 'seated upon a mossy toadstool in a hidden forest hollow',
      wisdomPool: [
        'Small footsteps kept with patience uncover paths that hurried eyes walk past.',
        'Where moss drinks the morning mist, quiet travelers always find gentle shelter.',
        'A soft light ahead is not a command, only a friend reminding you that you are not alone.',
        'Listen between the rustling ferns, for the forest remembers every kind heart that wanders it.',
      ],
    },
  },
  {
    index: 1,
    name: 'Silvermoon Hollow',
    subtitle: 'Lunar Storm Sanctuary',
    themeKind: 'moon',
    atmosphereMode: 'lightning',
    puzzleKind: 'lunar_echo',
    skyZenith: '#081236',
    skyHorizon: '#4369ad',
    skyGround: '#162447',
    auroraColor: '#86add9',
    fogColor: '#253f6e',
    fogDensity: 0.0025,
    hemiSky: '#c4d8f2',
    hemiGround: '#32456e',
    hemiIntensity: 1.40,
    sunColor: '#d9e6f5',
    sunIntensity: 2.15,
    rimColor: '#88b0e0',
    rimIntensity: 0.72,
    groundBase: '#45597d',
    groundAccent: '#6d87b5',
    groundRidge: '#97accf',
    pathColor: '#8498bd',
    waterColor: '#225194',
    waterGlow: '#9ec4e8',
    mistColor: '#90afd6',
    beamColor: '#b8d4f0',
    massiveProps: ['lunar_column', 'lunar_pyramid'],
    smallProps: ['moon_pebble_cairn', 'lunar_crystal_tuft'],
    propPool: ['lunar_column', 'lunar_pyramid', 'moon_pebble_cairn', 'lunar_crystal_tuft'],
    foodNames: ['Silverleaf Berry', 'Moondew Pear', 'Frostmint Blossom'],
    foodColor: '#6ab0d9',
    secrets: [
      {
        kind: 'lore_shrine',
        name: 'Moonlit Star Shard',
        lore: 'A sliver of fallen starlight cooled in silver lunar dew.',
      },
    ],
    creature: {
      id: 'owl',
      name: 'Noctis',
      title: 'Starwing Moon Owl',
      modelFile: 'assets/models/creature_owl.glb',
      spriteFile: 'assets/creatures/owl.png',
      portraitFile: 'assets/bestiary/owl.png',
      accentColor: '#a69cd9',
      habitatHint: 'perched quietly among towering silver columns and lunar pyramids',
      wisdomPool: [
        'Even the quietest moon borrows its brightness from a distant warmth and shares it freely.',
        'When the night feels wide, look upward once and then trust the steady ground beneath your paws.',
        'True sight is not piercing the dark, but noticing what already shimmers beside you.',
        'Wings rest most easily after a journey flown without fear.',
      ],
    },
  },
  {
    index: 2,
    name: 'Prismveil Mirage',
    subtitle: 'Psychedelic Multi-Moon Realm',
    themeKind: 'magical_planet_1',
    atmosphereMode: 'psychedelic',
    puzzleKind: 'crystal_chimes',
    skyZenith: '#1d0b3d',
    skyHorizon: '#8a2d7c',
    skyGround: '#1a1238',
    auroraColor: '#36c9b8',
    fogColor: '#3a1d5c',
    fogDensity: 0.0018,
    hemiSky: '#d49be8',
    hemiGround: '#1e424f',
    hemiIntensity: 1.42,
    sunColor: '#f0b878',
    sunIntensity: 2.05,
    rimColor: '#48c7b8',
    rimIntensity: 0.76,
    groundBase: '#2d1c4d',
    groundAccent: '#1f5c66',
    groundRidge: '#8c3b78',
    pathColor: '#b06e48',
    waterColor: '#2d2478',
    waterGlow: '#52ccb8',
    mistColor: '#8c52a8',
    beamColor: '#88e0cf',
    massiveProps: ['prism_crystal', 'mirage_column'],
    smallProps: ['nocturne_bulb', 'star_reed_clump'],
    propPool: ['prism_crystal', 'mirage_column', 'nocturne_bulb', 'star_reed_clump'],
    foodNames: ['Prismatic Nectar Pod', 'Mirage Melon', 'Chroma Dewfruit'],
    foodColor: '#52c4a8',
    secrets: [
      {
        kind: 'golden_nectar',
        name: 'Prismatic Dewdrop',
        lore: 'A crystalline droplet holding seven tiny moons in golden refraction.',
      },
    ],
    creature: {
      id: 'dragon',
      name: 'Vesper',
      title: 'Perched Jade Dragon',
      modelFile: 'assets/models/creature_dragon.glb',
      spriteFile: 'assets/creatures/dragon.png',
      portraitFile: 'assets/bestiary/dragon.png',
      accentColor: '#58c9a2',
      habitatHint: 'perched beneath towering prismatic crystals under a sky of many moons',
      wisdomPool: [
        'Strength needs no roar when curiosity turns every strange horizon into a welcoming meadow.',
        'Crystals grow facet by facet in stillness, just as courage grows one gentle step at a time.',
        'To treasure a world is to walk through it lightly and leave its wonder unbroken.',
        'Even under seven drifting moons, a calm rhythm guides every pawstep.',
      ],
    },
  },
  {
    index: 3,
    name: 'Ultraviolet Expanse',
    subtitle: 'Dark Ultraviolet Realm',
    themeKind: 'magical_planet_2',
    atmosphereMode: 'ultraviolet',
    puzzleKind: 'constellation_rings',
    skyZenith: '#04020e',
    skyHorizon: '#1a0d3d',
    skyGround: '#060414',
    auroraColor: '#7b3ff2',
    fogColor: '#12092b',
    fogDensity: 0.0024,
    hemiSky: '#5c47a8',
    hemiGround: '#140d33',
    hemiIntensity: 1.05,
    sunColor: '#8c72e8',
    sunIntensity: 1.55,
    rimColor: '#2ad4f5',
    rimIntensity: 0.85,
    groundBase: '#0d0a24',
    groundAccent: '#1b1442',
    groundRidge: '#2e1b66',
    pathColor: '#3b2578',
    waterColor: '#0e0c3b',
    waterGlow: '#38c9f0',
    mistColor: '#4a288f',
    beamColor: '#8d6eff',
    massiveProps: ['thermal_pyramid', 'thermal_arch'],
    smallProps: ['ember_vent', 'solar_blossom'],
    propPool: ['thermal_pyramid', 'thermal_arch', 'ember_vent', 'solar_blossom'],
    foodNames: ['Ultraviolet Berry', 'Blacklight Lotus', 'Neon Dusk Plum'],
    foodColor: '#c94be8',
    secrets: [
      {
        kind: 'lore_shrine',
        name: 'Astral Compass Feather',
        lore: 'A gilded plume that always leans gently toward hidden warmth.',
      },
    ],
    creature: {
      id: 'deer',
      name: 'Aurelia',
      title: 'Star-Speckled Deer',
      modelFile: 'assets/models/creature_deer.glb',
      spriteFile: 'assets/creatures/deer.png',
      portraitFile: 'assets/bestiary/deer.png',
      accentColor: '#66d4ff',
      habitatHint: 'standing gracefully amidst stepped obsidian pyramids and towering basalt arches',
      wisdomPool: [
        'Every spark of warmth upon your path is a beacon calling wanderers toward one another.',
        'Grace is simply moving at the pace your breath asks for.',
        'Strange worlds glow brightest when you see them with gentle eyes.',
        'Follow the quiet warmth in your chest, for it always knows the direction of home.',
      ],
    },
  },
  {
    index: 4,
    name: 'Elderwood Sanctuary',
    subtitle: 'Ancient Twilight Monoliths',
    themeKind: 'earth_forest',
    atmosphereMode: 'majestic',
    puzzleKind: 'spirit_lanterns',
    skyZenith: '#182b52',
    skyHorizon: '#cc8a52',
    skyGround: '#243622',
    auroraColor: '#d9c07c',
    fogColor: '#525c48',
    fogDensity: 0.0025,
    hemiSky: '#e8d2b0',
    hemiGround: '#38542e',
    hemiIntensity: 1.48,
    sunColor: '#e6bf73',
    sunIntensity: 2.35,
    rimColor: '#d9ae62',
    rimIntensity: 0.68,
    groundBase: '#355c30',
    groundAccent: '#5a823f',
    groundRidge: '#8f7247',
    pathColor: '#9e7d50',
    waterColor: '#1f707d',
    waterGlow: '#94d4c2',
    mistColor: '#d9be94',
    beamColor: '#e0cb89',
    massiveProps: ['sanctuary_column', 'sanctuary_pyramid'],
    smallProps: ['firefly_stump', 'lantern_post'],
    propPool: ['sanctuary_column', 'sanctuary_pyramid', 'firefly_stump', 'lantern_post'],
    foodNames: ['Golden Acorn Sweet', 'Amber Woodland Berry', 'Warm Hearth Plum'],
    foodColor: '#d47c2c',
    secrets: [
      {
        kind: 'mossy_alcove',
        name: 'Hearthlight Amber Seed',
        lore: 'A glowing amber seed said to bloom only for patient wanderers.',
      },
    ],
    creature: {
      id: 'sprite',
      name: 'Solis',
      title: 'Golden Starlight Sprite',
      modelFile: 'assets/models/creature_sprite.glb',
      spriteFile: 'assets/creatures/sprite.png',
      portraitFile: 'assets/bestiary/sprite.png',
      accentColor: '#e0bc66',
      habitatHint: 'hovering with golden wings among moss-draped twilight columns and pyramids',
      wisdomPool: [
        'Home is sweeter after a long journey because you carry every quiet spark back inside you.',
        'The hearth does not hurry the traveler; it simply keeps its lantern warm until you arrive.',
        'Rest is part of the adventure, and dreams are where the sanctuary whispers thank you.',
        'Every friend met along the trail walks beside you all the way to your den.',
      ],
    },
  },
];

export const BONUS_GOLDEN_CREATURE = {
  id: 'golden_fox',
  name: 'Oriel',
  title: 'Gilded Spirit Fox',
  realmLabel: 'Secret Guardian · All Realms',
  portraitFile: 'assets/bestiary/golden_fox.png',
  accentColor: '#f7cc6a',
  wisdom: 'Those who look closely in quiet corners discover that the whole wild was glowing for them all along.',
} as const;
