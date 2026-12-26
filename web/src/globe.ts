import {
  ArcGisMapServerImageryProvider,
  BillboardCollection,
  buildModuleUrl,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Cesium3DTileset,
  CesiumWidget,
  Color,
  createWorldImageryAsync,
  createWorldTerrainAsync,
  DirectionalLight,
  DynamicAtmosphereLightingType,
  EllipsoidTerrainProvider,
  HeightmapTerrainData,
  HorizontalOrigin,
  Ion,
  Material,
  Math as CMath,
  NearFarScalar,
  PolylineCollection,
  PrimitiveCollection,
  SceneMode,
  SceneTransforms,
  TileMapServiceImageryProvider,
  VerticalOrigin,
  type Billboard,
  type ImageryLayer,
  type ImageryProvider,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { Fire } from '../../shared/hazards';
import type { Place, Quake, StatusId } from '../../shared/live';
import { lightenAir } from './air';
import { shortName } from './names';
import { CITY_FONT, COUNTRY_FONT, draw, MARGIN, type Taken, widthOf } from './label';
import { type Box, Near, type PlaceRow } from './near';
import { Streets } from './streets';
import { Towns, TOWNS_BELOW } from './towns';
import { Earth, sunDirection } from './earth';
import { Space } from './space';
import { Lines, type Pen } from './ink';
import { Land, type Look, NEAR_BELOW, smooth } from './land';
import { Pace } from './pace';
import { Rig, type View } from './rig';
import { lineShape } from './shapes';
import { SkyLayer } from './sky';
import { FLAME, FLAME_HEART } from './ui/dom';

/**
 * The globe.
 *
 * Everything on it is a batched primitive rather than a Cesium entity: country
 * fills and borders (land.ts), and one each for pins, quakes and names. A status
 * change is then a dot of colour written, not a rebuild of every country, and
 * scenes are only rendered when something moved, so a page left open on a
 * second screen does not keep the GPU busy.
 *
 * Whatever is drawn from a picture is drawn at the size it will have on this
 * screen. Shrunk or stretched by the graphics card, it goes jagged or soft.
 */

export type ImagerySource = 'esri' | 'ion' | 'google3d';
export type Layer = 'night' | 'quakes' | 'fires' | 'names' | 'pins';

/*
 * Status fills, in the same print tones the interface uses. Alpha stays low
 * because the imagery has to read through them.
 */
const FILL: Record<StatusId, Color> = {
  war: Color.fromCssColorString('#c8372d').withAlpha(0.52),
  conflict: Color.fromCssColorString('#b86b2e').withAlpha(0.44),
  tension: Color.fromCssColorString('#b9972f').withAlpha(0.3),
  peace: Color.fromCssColorString('#4f7a54').withAlpha(0.2),
  unknown: Color.fromCssColorString('#000000').withAlpha(0.01),
};

const BORDER: Record<StatusId, Color> = {
  war: Color.fromCssColorString('#e06a5f'),
  conflict: Color.fromCssColorString('#cf9160'),
  tension: Color.fromCssColorString('#cbad53').withAlpha(0.85),
  peace: Color.fromCssColorString('#7ba381').withAlpha(0.7),
  unknown: Color.fromCssColorString('#ede8e0'),
};
/** Two countries share a line, which takes the colour of the graver of them. */
const RANK: Record<StatusId, number> = { unknown: 0, peace: 1, tension: 2, conflict: 3, war: 4 };
/** With the weather on, how much of a country's colour is left. It has to show through to the rain. */
const FILL_UNDER_WEATHER = 0.3;
/** Laid over every other country while one is open, so the eye goes to it. */
const VEIL = Color.BLACK.withAlpha(0.16);

const PAPER = Color.fromCssColorString('#ede8e0');
const INK_RED = Color.fromCssColorString('#c8372d');
const PIN: Record<StatusId, Color> = {
  war: Color.fromCssColorString('#e8564a'),
  conflict: Color.fromCssColorString('#dd8f4d'),
  tension: Color.fromCssColorString('#e0bd4f'),
  peace: PAPER,
  unknown: PAPER,
};

const EARTH_RADIUS = 6_378_137;
/** As near as a country is framed, in metres: the Vatican, with the streets round it. */
const CLOSEST_COUNTRY = 2500;
/** Where the globe faces on arrival, in degrees. */
const HOME: [number, number] = [18, 20];
/** Pixels between a country's centre and its name: below the dot of its news, closer where there is less room, or on it without one. */
const NAME_DROP = { roomy: 10, tight: 5, alone: -8 };
/** Half the height of a name. */
const NAME_HALF = 8;
/** A country drawn smaller than this below its dot has no room for its name there, which would stand on its neighbour. */
const NAME_ROOM = { roomy: 22, tight: 9 };
/** A name goes once its country is this many times the view: it would stand on some field. */
const NAME_TOO_CLOSE = 3;
/** A news dot stands for a whole country, so it goes before it could be taken for a place in it. */
const PIN_FADES = new NearFarScalar(2.6e5, 0, 6.5e5, 1);
/** The dots on the cities themselves come in as that one goes, so there is always news on the map. */
const CITY_PIN_FADES = new NearFarScalar(2.6e6, 1, 3.6e6, 0);
/** Below this height the name of a city in the news makes room for its dot. */
const CITY_PINS_BELOW = 3.1e6;
/** How the satellite pictures are toned: as a backdrop from far off, as they are from close by. */
const TONED = { brightness: 0.79, saturation: 0.68, contrast: 0.96 };
const TONE_FADES = [3e5, 4e6] as const;
/** Pictures that fail in a row before the reader is told. One lost now and then is nothing. */
const FAILURES = 6;
/** Seconds a name takes to come or go. */
const NAME_FADE = 0.22;

/** A paper line with a soft edge, drawn round the open country. */
const OUTLINE_PEN: Pen = {
  width: 5.5,
  source: `
  float out_ = off / 3.0;
  colour.a *= max(0.94 - 0.94 * smoothstep(0.14, 0.34, out_), pow(1.0 - min(out_, 1.0), 2.0) * 0.22);`,
};

/** A line that is drawn outwards by moving `head` from 0 to 1, and thins as it goes. */
const arcMaterial = (ink: Color, end: number): Material =>
  new Material({
    fabric: {
      type: 'WorldPulseArc',
      uniforms: { ink, end, head: 0 },
      source: `
czm_material czm_getMaterial(czm_materialInput here) {
  czm_material material = czm_getDefaultMaterial(here);
  float along = here.st.s;
  float drawn = 1.0 - smoothstep(head - 0.004, head, along);
  float spark = exp(-pow((head - along) / 0.05, 2.0)) * (1.0 - smoothstep(0.85, 1.0, head));
  material.diffuse = ink.rgb;
  material.alpha = clamp(ink.a * mix(1.0, end, along) + spark * 0.7, 0.0, 1.0) * drawn;
  return material;
}`,
    },
    translucent: true,
  });

/** What the pointer found. Attached to every pickable primitive as its id. */
export type PickId = { iso2: string } | { quake: string } | { fire: string } | { place: string };

/** A country, to fit in the view, or a city, to be seen from so high. */
type Framed = { bbox: [number, number, number, number]; centroid: [number, number] } | { lon: number; lat: number; height: number };

export interface GlobeCountry {
  iso2: string;
  name: string;
  centroid: [number, number];
  bbox: [number, number, number, number];
}

interface Pin {
  iso2: string;
  centroid: [number, number];
  status: StatusId;
  count: number;
}

/** A city in the news. `key` is its `placeKey`. */
interface CityPin {
  key: string;
  place: Place;
  status: StatusId;
  count: number;
}

export interface GlobeOptions {
  container: HTMLElement;
  /** Where data providers are credited. Their terms require it to be visible. */
  credits: HTMLElement;
  /** A phone: smaller pictures, and less imagery loaded ahead. */
  lowDetail: boolean;
  /** It took too much memory here before: everything that can be done without is. */
  light: boolean;
  reducedMotion: boolean;
  imagery: ImagerySource;
  ionToken?: string | null;
  googleKey?: string | null;
  onPickCountry: (iso2: string | null) => void;
  onPickPlace: (key: string) => void;
  onPickQuake: (id: string) => void;
  onPickFire: (id: string) => void;
  onHover: (hit: { iso2?: string; quake?: string; fire?: string; place?: string; x: number; y: number } | null) => void;
  /** Satellite tiles cannot load. The built-in map underneath still shows. */
  onImageryError: (message: string) => void;
  /** Nothing more will be drawn: the device took the picture away, or the engine gave up. */
  onStopped: () => void;
  /** What lies over the map and has to stay legible. No name is put under it. */
  over: Element[];
  /** The view has moved: what is in the middle of it, and how much ground a pixel covers. */
  onView: (view: { lon: number; lat: number; height: number; metresPerPixel: number }) => void;
}

/**
 * A globe that is round from the first picture.
 *
 * The engine gives every tile 16 points a side, and the first two tiles are
 * half the Earth each: a ball with corners. Where finer tiles meet them the
 * edges miss by up to 26 km, and the light behind shows through the gap. With
 * points at the same places on every large tile, the edges always meet.
 */
function smoothGlobe(): EllipsoidTerrainProvider {
  const globe = new EllipsoidTerrainProvider();
  globe.requestTileGeometry = (_x, _y, level) => {
    const side = Math.max(16, 128 >> level) + 1;
    return Promise.resolve(new HeightmapTerrainData({ buffer: new Uint8Array(side * side), width: side, height: side }));
  };
  return globe;
}

export class Globe {
  readonly widget: CesiumWidget;
  private readonly reducedMotion: boolean;
  private readonly land: Land;
  private readonly outlines: PrimitiveCollection;
  private outline: Lines | null = null;
  private statuses = new Map<string, StatusId>();
  private selected: string | null = null;
  private hovered: string | null = null;
  private readonly pins: BillboardCollection;
  private readonly cityPins: BillboardCollection;
  private readonly flames: BillboardCollection;
  private readonly rings: BillboardCollection;
  private readonly names: BillboardCollection;
  private readonly towns: Towns;
  private readonly streets: Streets;
  private metresPerPixel = Infinity;
  private readonly near: Near;
  private cities: PlaceRow[] = [];
  private citiesAsked = false;
  private satellite: ImageryLayer | null = null;
  private failures = 0;
  /** Largest country first, which is the order names are given room in. */
  /** Countries with a dot for their news. */
  private dotted = new Set<string>();
  private nameInfo: Array<{ iso2: string; below: number; drop: number; text: string; mark: Billboard; drawn: number; position: Cartesian3; normal: Cartesian3; metres: number; width: number; wanted: boolean; alpha: number }> = [];
  private readonly namesFrom = new Cartesian3();
  private namesWidth = 0;
  private readonly lines: PolylineCollection;
  private readonly earth: Earth;
  private readonly space: Space;
  /** Rain and cloud, for sky.ts to fill. */
  readonly sky: SkyLayer;
  private weather = false;
  /** The time the sun is shown for, when that is not now. */
  private time: number | null = null;
  private readonly rig: Rig;
  private tileset: Cesium3DTileset | null = null;
  /** What the camera is framing, so it can be framed again when the room for it changes. */
  private framed: 'home' | Framed | null = 'home';
  /** Device pixels drawn for each CSS pixel. */
  private density = 1;
  private countries: GlobeCountry[] = [];
  private pinned: Pin[] = [];
  private pinnedCities: CityPin[] = [];
  /** The same cities as the towns they are, to be named before any other. */
  private inNews: ReadonlyMap<string, PlaceRow> = new Map();
  private burning: Fire[] = [];
  private burntAt = 0;
  private shaking: Quake[] = [];
  private shakenAt = 0;
  /** How strongly unmarked borders are drawn, in steps, by how close the camera is. */
  private borderStep = -1;
  private pointer: Cartesian2 | null = null;
  private pointerStale = false;
  private imageryFailed = false;
  private lineRun = 0;

  constructor(private readonly opts: GlobeOptions) {
    this.reducedMotion = opts.reducedMotion;
    if (opts.ionToken) Ion.defaultAccessToken = opts.ionToken;

    this.widget = new CesiumWidget(opts.container, {
      // No default base layer. Without this, Cesium creates an Ion imagery
      // layer and requests api.cesium.com on every load.
      baseLayer: false,
      sceneMode: SceneMode.SCENE3D,
      scene3DOnly: true,
      // Smooth by default; real terrain needs an Ion token and costs bandwidth
      // that buys little at the zoom levels this app uses.
      terrainProvider: smoothGlobe(),
      creditContainer: opts.credits,
      requestRenderMode: true,
      maximumRenderTimeChange: Infinity,
      useBrowserRecommendedResolution: false,
      showRenderLoopErrors: false,
      orderIndependentTranslucency: false,
      contextOptions: { webgl: { alpha: true, powerPreference: 'high-performance' } },
    });

    const { scene } = this.widget;
    const stopped = () => {
      this.widget.useDefaultRenderLoop = false;
      opts.onStopped();
    };
    this.widget.canvas.addEventListener('webglcontextlost', stopped);
    scene.renderError.addEventListener(stopped);
    this.stretch = this.widget.canvas.style.imageRendering;
    this.fitScreen();

    scene.backgroundColor = Color.TRANSPARENT;
    scene.globe.baseColor = Color.fromCssColorString('#12110f');
    // Air at the edge of the globe, lit from where the sun is.
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.brightnessShift = -0.28;
      scene.skyAtmosphere.saturationShift = -0.05;
      lightenAir(scene);
    }
    scene.atmosphere.dynamicLighting = DynamicAtmosphereLightingType.SCENE_LIGHT;
    if (scene.skyBox) scene.skyBox.show = false;
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    scene.globe.showGroundAtmosphere = false;
    scene.fog.enabled = false;
    scene.globe.enableLighting = false;
    scene.highDynamicRange = false;
    // Enough of it kept that turning back the way you came does not load it
    // again. Each is a third of a megabyte or more, which a phone has less of.
    scene.globe.tileCacheSize = opts.light ? 30 : opts.lowDetail ? 140 : 480;
    scene.globe.preloadSiblings = !opts.lowDetail;

    // The engine's own controls glide only after a very quick drag and zoom in
    // steps, so the camera is moved by the rig instead.
    scene.screenSpaceCameraController.enableInputs = false;

    const file = (name: string) => new URL(`data/${name}`, document.baseURI).href;
    // Before everything else, which lies over it.
    this.space = scene.primitives.add(new Space(scene, { at: file, render: () => this.render() }));
    this.earth = new Earth(scene, { density: this.density, small: opts.lowDetail, at: file, render: () => this.render() });
    scene.globe.material = this.earth.material;
    this.sky = new SkyLayer(scene, this.earth.material, () => this.render());

    // In the order they lie on each other: countries, the open one's outline,
    // arcs, streets, towns, fires, pins, the pins of cities, quakes, names.
    this.land = new Land(
      scene.primitives,
      file,
      () => {
        // The finer border may be there only now, with the globe already at rest.
        this.showOutline();
        this.render();
      },
      () => {
        this.outlineStale = true;
      },
      !opts.light,
    );
    this.near = new Near(file, {
      onSquare: (square) => {
        this.land.addNear(square);
        this.lookNear();
      },
      onDrop: (name) => this.land.dropNear(name),
    });
    this.outlines = scene.primitives.add(new PrimitiveCollection());
    this.lines = scene.primitives.add(new PolylineCollection());
    this.streets = new Streets(scene, scene.primitives, {
      most: opts.lowDetail ? 40 : 110,
      mostPictures: opts.lowDetail ? 160 : 420,
      onStreets: () => this.placeAgain(),
    });
    this.towns = new Towns(scene, scene.primitives, opts.lowDetail ? 34 : 80);
    this.flames = scene.primitives.add(new BillboardCollection({ scene }));
    this.pins = scene.primitives.add(new BillboardCollection({ scene }));
    this.cityPins = scene.primitives.add(new BillboardCollection({ scene }));
    this.rings = scene.primitives.add(new BillboardCollection({ scene }));
    this.names = scene.primitives.add(new BillboardCollection({ scene }));

    const canvas = this.widget.canvas;
    this.rig = new Rig(
      {
        surface: canvas,
        focal: () => canvas.clientHeight / 2 / Math.tan(this.fovy() / 2),
        apply: (view, lean) => this.aim(view, lean),
        reducedMotion: opts.reducedMotion,
        onTap: (x, y) => this.tap(x, y),
        onTake: () => {
          this.framed = null;
        },
      },
      { lon: CMath.toRadians(HOME[0]), lat: CMath.toRadians(HOME[1]), height: 2e7 },
    );
    this.widget.clock.onTick.addEventListener(() => this.tick());

    void this.setImagery(opts.imagery);
    this.moveSun();
    window.setInterval(() => this.moveSun(), 60_000);
    this.installHover();
    this.frameHome();

    // Keep whatever is framed in frame as the space for it changes.
    let sized = false;
    const watch = new ResizeObserver((changes) => {
      const resized = changes.some(({ target }) => target === opts.container);
      if (resized) {
        this.fitScreen();
        this.widget.resize();
      }
      // A bar that comes or goes. Most only change their words, which must not end a flight.
      const uncovered = this.measureBelow(sized);
      if (!resized && !uncovered) return;
      this.reframe(sized);
      sized = true;
      this.placeAgain();
    });
    for (const element of [opts.container, ...opts.over]) watch.observe(element);
  }

  /**
   * Draws at the screen's own sharpness. Two device pixels to a CSS one are
   * always drawn, and more where they stay few enough: a phone at 3x, whose
   * globe is still half the size of a laptop's. Asked again whenever the view
   * changes size, because zooming the page or moving the window to another
   * screen changes the answer.
   */
  private fitScreen(): void {
    const ratio = window.devicePixelRatio || 1;
    const { clientWidth, clientHeight } = this.widget.canvas;
    const affordable = this.opts.light ? 2 : Math.sqrt(MOST_PIXELS / Math.max(1, clientWidth * clientHeight));
    const density = Math.min(ratio, Math.max(2, affordable));
    this.widget.resolutionScale = (density * this.drawnShare) / ratio;
    if (density === this.density && this.sharp) return;
    this.sharp = true;
    this.density = density;
    this.smooth();
    // The engine counts imagery in CSS pixels, so on a sharp screen it stops at
    // half the detail there is room for. Past two a photograph gains nothing.
    this.widget.scene.globe.maximumScreenSpaceError = (this.opts.lowDetail ? 1.6 : 1.3) / Math.min(2, density);
    if (this.pinned.length) this.setPins(this.pinned);
    if (this.pinnedCities.length) this.setCities(this.pinnedCities);
    if (this.shaking.length) this.setQuakes(this.shaking, this.shakenAt);
    if (this.burning.length) this.setFires(this.burning, this.burntAt);
    for (const name of this.nameInfo) name.drawn = 0;
    this.towns?.clear();
    this.streets?.clear();
    Cartesian3.clone(Cartesian3.ZERO, this.namesFrom);
  }
  private sharp = false;

  private readonly pace = new Pace();
  /** Of the pixels along each side that there are when it stands still. */
  private drawnShare = 1;
  private pacedAt = 0;
  /** Something has asked for a new picture since the last frame. */
  private asked = false;
  /** Frames with something new to show, give or take the odd one without. */
  private streak = 0;
  private quiet = 0;
  private movedAt = 0;
  private ready = false;
  /** How the engine asks for its picture to be stretched to the page. */
  private stretch = '';

  /**
   * Watches how fast frames follow each other while the globe or the weather
   * moves, and where that is too slow draws fewer pixels until it stands still.
   * Anything else that changes, a name coming up say, is drawn as sharp as ever.
   */
  private keepPace(now: number): void {
    const gap = now - this.pacedAt;
    this.pacedAt = now;
    const { busy } = this.rig;
    const turning = this.rig.idling && !this.rig.still;
    const moving = busy || this.sky.moving();
    if (moving) this.movedAt = now;
    if (this.asked && (moving || turning)) {
      this.quiet = 0;
      if (++this.streak > 3 && this.ready) this.pace.sample(gap, !moving);
    } else if (++this.quiet > 2) this.streak = 0;
    this.asked = false;
    // Turning by itself is a nicety, and not worth a globe that is soft or slow to answer.
    this.rig.still = !this.pace.easy;

    // A moment longer, so that one pull after another is not sharp in between.
    const share = moving || (this.drawnShare < 1 && now - this.movedAt < 140) ? Math.max(this.pace.share, Math.min(1, LEAST_DENSITY / this.density)) : 1;
    if (share === this.drawnShare) return;
    this.drawnShare = share;
    this.widget.resolutionScale = (this.density * share) / (window.devicePixelRatio || 1);
    // Smoothing edges costs as much again, and nobody sees it on the move.
    this.smooth();
    // The engine has it stretched in blocks.
    this.widget.canvas.style.imageRendering = share < 1 ? 'auto' : this.stretch;
  }

  /** Edges are smoothed by drawing each pixel several times over. Past two and a half pixels to a point nobody can tell four from two, which take half the room. */
  private smooth(): void {
    this.widget.scene.msaaSamples = this.drawnShare < 1 ? 1 : this.opts.light || this.density > 2.5 ? 2 : 4;
  }

  private fovy(): number {
    return (this.widget.camera.frustum as { fovy?: number }).fovy ?? CMath.PI_OVER_THREE;
  }

  private leaning = 0;
  private aim(view: View, lean = this.leaning): void {
    const { camera } = this.widget;
    camera.setView({ destination: Cartesian3.fromRadians(view.lon, view.lat, view.height) });
    if (lean) camera.lookDown(lean);
    this.leaning = lean;
    this.moved = true;
    const across = 2 * Math.tan(this.fovy() / 2) * view.height;
    // By what the eye can tell apart, so past two device pixels no finer.
    const density = Math.min(2, this.density);
    this.land?.setGrain(across / (this.widget.canvas.clientHeight * density) / 111_000, density);
    const step = Math.round(CMath.clamp(Math.log(2.4e7 / view.height) / Math.log(2.4e7 / 2e6), 0, 1) * 5);
    if (step !== this.borderStep) {
      this.borderStep = step;
      this.repaint();
    }
    this.land?.setHeight(view.height, this.near.complete);
    this.showOutline();
    if (this.satellite) {
      // Never quite as they are: at exactly that the engine swaps shaders, and drops a frame.
      const toned = Math.max(0.001, smooth(TONE_FADES[0], TONE_FADES[1], view.height));
      for (const [key, to] of Object.entries(TONED)) this.satellite[key as keyof typeof TONED] = 1 + (to - 1) * toned;
    }
    this.metresPerPixel = across / this.widget.canvas.clientHeight;
    this.opts.onView({
      lon: CMath.toDegrees(view.lon),
      lat: CMath.toDegrees(view.lat),
      height: view.height,
      metresPerPixel: this.metresPerPixel,
    });
  }

  /** The open country's outline gives way to its finer border close to. */
  private showOutline(): void {
    if (this.outline) this.outline.shown = 1 - this.land.closeUp;
  }

  /** What is in view, in degrees, or null while that is half the world. */
  private viewBox(): Box | null {
    const view = this.widget.camera.computeViewRectangle();
    if (!view) return null;
    const [west, south, east, north] = [view.west, view.south, view.east, view.north].map(CMath.toDegrees) as [number, number, number, number];
    return { west, south, east, north };
  }

  /** Asks for what is only shown close to, for the part in view. */
  private lookNear(): void {
    const { height } = this.rig.view;
    if (height < TOWNS_BELOW * 1.4 && !this.citiesAsked) {
      this.citiesAsked = true;
      this.near.cities().then(
        (cities) => {
          this.cities = cities;
          this.placeAgain();
        },
        // Asked again when the globe next comes to rest.
        () => (this.citiesAsked = false),
      );
    }
    const box = height < NEAR_BELOW ? this.viewBox() : null;
    if (box) this.near.look(box);
    // Streets only where the reader stops: their squares are large. Google's globe has its own ground.
    if (!this.rig.busy) this.streets.look(this.tileset ? null : box, this.metresPerPixel);
    this.land.setHeight(height, box !== null && this.near.complete);
    this.showOutline();
    this.placeAgain();
  }

  private placeAgain(): void {
    Cartesian3.clone(Cartesian3.ZERO, this.namesFrom);
    this.render();
  }

  private ticked = 0;
  private lookedNear = 0;
  private wasBusy = false;
  /** The view has changed since it was last looked at closely. */
  private moved = false;
  /** The open country's outline is for a view from another height. */
  private outlineStale = false;
  private tick(): void {
    const now = performance.now();
    this.keepPace(now);
    const { busy } = this.rig;
    // The idle turn is so slow that half the frames look the same as all of them.
    if (!busy && !this.wasBusy && this.rig.idling && now - this.ticked < 30) return;
    const dt = Math.min(0.06, (now - this.ticked) / 1000);
    this.ticked = now;
    if (this.rig.step(now)) this.render();
    if (this.fadeNames(dt)) this.render();
    if (this.towns.fade(dt, this.density)) this.render();
    if (this.streets.fade(dt, this.density)) this.render();
    // Squares are asked for on the way down too, a few times a second.
    if (busy && this.rig.view.height < NEAR_BELOW && now - this.lookedNear > 350) {
      this.lookedNear = now;
      this.lookNear();
    }
    // What is under the pointer is only worked out once the globe holds still:
    // doing it is a render of its own, and mid-drag it cost every other frame.
    if (busy && this.hovered !== null) this.point(null);
    if (this.wasBusy && !busy) this.pointerStale = true;
    if (!busy && this.moved) {
      this.moved = false;
      this.earth.lookCloser(this.widget.camera);
      this.lookNear();
    }
    this.wasBusy = busy;
    // A long coast takes longer to go over than there is between two frames.
    if (!busy && this.outlineStale) this.drawOutline();
    if (!busy && this.pointerStale) this.hover();
  }

  render(): void {
    this.asked = true;
    if (!this.widget.isDestroyed()) this.widget.scene.requestRender();
  }

  /** Called after every rendered frame, which is whenever anything moved. */
  onFrame(fn: () => void): void {
    this.widget.scene.postRender.addEventListener(fn);
  }

  // -------------------------------------------------------------------------
  // Imagery
  // -------------------------------------------------------------------------

  async setImagery(source: ImagerySource): Promise<void> {
    const layers = this.widget.imageryLayers;

    // Ships with the app, so there is always a real map even if every
    // satellite provider is unreachable. Dimmed, because it is a backdrop.
    if (!layers.length) {
      try {
        const base = await TileMapServiceImageryProvider.fromUrl(buildModuleUrl('Assets/Textures/NaturalEarthII'));
        const layer = layers.addImageryProvider(base, 0);
        layer.brightness = 0.5;
        layer.saturation = 0.45;
        layer.contrast = 1.15;
        this.render();
      } catch {
        // The base colour and country fills still make a usable globe.
      }
    }

    try {
      if (source === 'google3d') {
        if (!this.opts.googleKey) throw new Error('no Google Maps key');
        // Photorealistic tiles are their own surface and replace the globe's.
        this.tileset = await Cesium3DTileset.fromUrl(
          `https://tile.googleapis.com/v1/3dtiles/root.json?key=${this.opts.googleKey}`,
          { showCreditsOnScreen: true },
        );
        this.widget.scene.primitives.add(this.tileset);
        this.widget.scene.globe.show = false;
        return;
      }
      let provider: ImageryProvider;
      if (source === 'ion') {
        if (!this.opts.ionToken) throw new Error('no Ion token');
        provider = await createWorldImageryAsync();
        this.widget.terrainProvider = await createWorldTerrainAsync();
      } else {
        provider = await ArcGisMapServerImageryProvider.fromUrl(
          'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer',
          { enablePickFeatures: false },
        );
      }
      // Listening also stops Cesium logging every failed tile to the console.
      provider.errorEvent.addEventListener((e: { message?: string }) => {
        this.failures += 1;
        if (this.failures >= FAILURES) this.imageryDown(e.message ?? 'tile request failed');
      });
      const layer = layers.addImageryProvider(provider, 1);
      Object.assign(layer, TONED);
      this.satellite = layer;
      this.aim(this.rig.view);
      if (source === 'esri') this.opts.credits.dataset['imagery'] = 'esri';
      this.render();
    } catch (err) {
      if (source !== 'esri') await this.setImagery('esri');
      else this.imageryDown(err instanceof Error ? err.message : String(err));
    }
  }

  private imageryDown(message: string): void {
    if (this.imageryFailed) return;
    this.imageryFailed = true;
    this.opts.onImageryError(message);
  }

  /** Light comes from where the sun is now. It moves a degree every four minutes. */
  private moveSun(): void {
    const date = new Date(this.time ?? Date.now());
    const sun = sunDirection(date);
    this.space.setTime(date, sun);
    this.earth.setSun(sun);
    this.widget.scene.light = new DirectionalLight({ direction: Cartesian3.negate(sun, new Cartesian3()) });
    this.render();
  }

  /** Turns the sun back to a time gone by, or with null to now. */
  setTime(time: number | null): void {
    if (time === this.time) return;
    this.time = time;
    this.moveSun();
  }

  /** The colours of the countries stand back while there is weather to see. */
  setWeather(on: boolean): void {
    if (this.weather === on) return;
    this.weather = on;
    this.pace.reset();
    this.repaint();
  }

  /** What is in view in degrees, or null where that is most of the world. */
  inView(): Box | null {
    const box = this.viewBox();
    return box && ((box.east - box.west + 360) % 360) < 130 && box.north - box.south < 100 ? box : null;
  }

  // -------------------------------------------------------------------------
  // Countries
  // -------------------------------------------------------------------------

  async loadCountries(countries: GlobeCountry[], statuses: Map<string, StatusId>): Promise<void> {
    this.statuses = statuses;
    this.countries = countries;
    await Promise.all([this.land.load(this.looks()), this.addNames(countries)]);
    // A country can be opened from its link before its shape has arrived.
    this.repaint();
    this.drawOutline();
    // Before this everything was slow, whatever the computer.
    window.setTimeout(() => (this.ready = true), 1500);
  }

  setStatuses(statuses: Map<string, StatusId>): void {
    this.statuses = statuses;
    this.repaint();
  }

  /** How every country looks now. Only what changed is written to the card. */
  private looks(): Map<string, Look> {
    const looks = new Map<string, Look>();
    const open = this.selected !== null && this.land.has(this.selected) ? this.selected : null;
    // Lines nobody has marked are faint from far off, where they crowd.
    const faint = 0.2 + 0.045 * this.borderStep;
    for (const { iso2 } of this.countries) {
      const status = this.statuses.get(iso2) ?? 'unknown';
      const veiled = open !== null && iso2 !== open;
      const hovered = iso2 === this.hovered;
      let fill = FILL[status];
      if (veiled) fill = over(VEIL, fill);
      if (this.weather && fill.alpha > 0.02) fill = fill.withAlpha(Math.max(0.02, fill.alpha * FILL_UNDER_WEATHER));
      if (hovered) fill = over(PAPER.withAlpha(0.17), fill);
      const strength = (status === 'unknown' ? faint : BORDER[status].alpha) * (veiled ? 0.6 : 1);
      const border = BORDER[status].withAlpha(strength);
      looks.set(iso2, {
        // The open country's own lines are never veiled by a neighbour's.
        rank: RANK[status] + (iso2 === open ? 10 : 0),
        fill,
        border,
        // The sea already marks a coast.
        coast: status === 'unknown' ? BORDER.unknown.withAlpha(strength * 0.72) : border,
        near: iso2 === open ? PAPER : BORDER[status].withAlpha(status === 'unknown' ? 0.8 : 0.95),
      });
    }
    return looks;
  }

  private repaint(): void {
    this.land.paint(this.looks());
  }

  private async addNames(countries: GlobeCountry[]): Promise<void> {
    // Drawn before its font arrives, a name would keep the wrong one.
    await Promise.all([COUNTRY_FONT, CITY_FONT].map((font) => document.fonts.load(font))).catch(() => undefined);
    this.nameInfo = countries
      .map((c) => {
        const [west, south, east, north] = c.bbox;
        const wide = ((east - west + 360) % 360) * Math.cos(CMath.toRadians((north + south) / 2));
        const position = Cartesian3.fromDegrees(c.centroid[0], c.centroid[1]);
        const text = shortName(c.iso2, c.name);
        return {
          text,
          position,
          normal: Cartesian3.normalize(position, new Cartesian3()),
          iso2: c.iso2,
          metres: Math.max(wide, (north - south) * 0.8) * 111_000,
          below: ((north - south) / 2) * 111_000,
          drop: NAME_DROP.alone,
          width: widthOf(text, COUNTRY_FONT),
          wanted: false,
          alpha: 0,
          drawn: 0,
          mark: this.names.add({
            position,
            show: false,
            horizontalOrigin: HorizontalOrigin.CENTER,
            verticalOrigin: VerticalOrigin.TOP,
            pixelOffset: new Cartesian2(0, NAME_DROP.alone - MARGIN),
            id: { iso2: c.iso2 } satisfies PickId,
          }),
        };
      })
      .sort((a, b) => b.metres - a.metres);
    this.widget.scene.preRender.addEventListener(() => this.placeNames());
  }

  /**
   * Chooses which names to show: those whose country is drawn wide enough to
   * hold them, faces the reader, and is clear of a larger country's name.
   */
  private placeNames(): void {
    if (!this.names.show) return;
    const { scene, camera, canvas } = this.widget;
    const at = camera.positionWC;
    const { height } = this.rig.view;
    if (Cartesian3.equalsEpsilon(at, this.namesFrom, 0, Math.min(2000, height * 0.004)) && canvas.clientWidth === this.namesWidth) return;
    Cartesian3.clone(at, this.namesFrom);
    this.namesWidth = canvas.clientWidth;

    const scale = canvas.clientHeight / (2 * Math.tan(this.fovy() / 2));
    const toCamera = new Cartesian3();
    const taken: Taken = this.covered();
    const under = (x: number, y: number, half: number) => taken.slice(0, covers).some(([X, Y, w, h]) => Math.abs(X - x) < w + half && Math.abs(Y - y) < h + NAME_HALF);
    const covers = taken.length;
    for (const name of this.nameInfo) {
      const { position, normal, metres, width, wanted } = name;
      Cartesian3.subtract(at, position, toCamera);
      const distance = Cartesian3.magnitude(toCamera);
      const facing = Cartesian3.dot(toCamera, normal) / distance;
      // Towards the edge of the globe a country is seen from the side.
      const drawn = ((metres * scale) / distance) * (0.4 + 0.6 * Math.max(0, facing));
      const below = ((name.below * scale) / distance) * facing;
      const dotted = this.pins.show && this.dotted.has(name.iso2);
      const drop = !dotted ? NAME_DROP.alone : below > NAME_ROOM.roomy ? NAME_DROP.roomy : NAME_DROP.tight;
      // A name already up is kept a little longer, so it does not flicker.
      const room = drawn > width * (wanted ? 0.72 : 0.83) && (!dotted || below > NAME_ROOM.tight * (wanted ? 0.85 : 1));
      let show = room && facing > (wanted ? 0.36 : 0.42) && (metres * scale) / distance < NAME_TOO_CLOSE * canvas.clientHeight;
      if (show) {
        const p = SceneTransforms.worldToWindowCoordinates(scene, position);
        const half = width / 2 + 5;
        // Where the words are, which is not the point the country is held by.
        const y = p ? p.y + drop + NAME_HALF : 0;
        show = p !== undefined && !under(p.x, y, half) && !taken.slice(covers).some(([X, Y, h]) => Math.abs(X - p.x) < h + half && Math.abs(Y - y) < 17);
        if (show) taken.push([p!.x, y, half, 8.5]);
      }
      name.wanted = show;
      if (show && name.drop !== drop) {
        name.drop = drop;
        name.mark.pixelOffset = new Cartesian2(0, drop - MARGIN);
      }
    }
    const news = this.cityPins.show && height < CITY_PINS_BELOW ? this.inNews : undefined;
    this.towns.place(height < TOWNS_BELOW ? this.viewBox() : null, height, [this.cities, ...this.near.inView().map((square) => square.places)], taken, news);
    const { lon, lat } = this.rig.view;
    this.streets.place(
      this.tileset ? null : { lon: CMath.toDegrees(lon), lat: CMath.toDegrees(lat) },
      this.metresPerPixel,
      { width: canvas.clientWidth, height: canvas.clientHeight },
      taken,
      !this.rig.busy,
    );
    // For the checks, which cannot read a picture.
    this.opts.container.dataset['streets'] = String(this.streets.named.length);
  }

  private coveredAt = -Infinity;
  private coveredBy: Taken = [];
  /** The parts of the view under buttons and the scale. Asked of the page twice a second at most. */
  private covered(): Taken {
    const now = performance.now();
    if (now - this.coveredAt > 500) {
      this.coveredAt = now;
      const { left, top } = this.widget.canvas.getBoundingClientRect();
      this.coveredBy = this.opts.over.flatMap((element) => {
        const box = element.getBoundingClientRect();
        return box.width && box.height ? [[box.left - left + box.width / 2, box.top - top + box.height / 2, box.width / 2, box.height / 2]] : [];
      }) as Taken;
    }
    return [...this.coveredBy];
  }

  /** Brings names in and out gently. Returns whether any is still on its way. */
  private fadeNames(dt: number): boolean {
    let moved = false;
    for (const name of this.nameInfo) {
      const to = name.wanted ? 1 : 0;
      if (name.alpha === to) continue;
      const step = this.reducedMotion ? 1 : dt / NAME_FADE;
      name.alpha = to ? Math.min(1, name.alpha + step) : Math.max(0, name.alpha - step);
      if (name.drawn !== this.density) {
        const { image, width, height } = draw({ text: name.text, font: COUNTRY_FONT, width: name.width }, this.density);
        name.mark.setImage(`name-${name.text}-${this.density}`, image);
        name.mark.width = width;
        name.mark.height = height;
        name.drawn = this.density;
      }
      name.mark.show = name.alpha > 0;
      name.mark.color = Color.WHITE.withAlpha(name.alpha);
      moved = true;
    }
    return moved;
  }

  select(iso2: string | null): void {
    if (this.selected === iso2) return;
    this.selected = iso2;
    this.drawOutline();
    this.repaint();
  }

  /**
   * A fine paper line round the open country, and a veil over everywhere else.
   * Filling it would hide the imagery and the status colour, which are what the
   * reader came to see.
   */
  private drawOutline(): void {
    this.outlineStale = false;
    this.outlines.removeAll();
    this.outline = null;
    const rings = this.selected ? this.land.outline(this.selected) : [];
    if (rings.length) {
      this.outline = this.outlines.add(new Lines(lineShape(rings.map((line) => ({ line, owners: [] }))), OUTLINE_PEN));
      this.outline!.paint(0, PAPER);
    }
    this.showOutline();
    this.render();
  }

  // -------------------------------------------------------------------------
  // News and earthquakes
  // -------------------------------------------------------------------------

  /** One dot per country in the news, its area in proportion to the stories. */
  setPins(pins: Pin[]): void {
    this.pinned = pins;
    this.dotted = new Set(pins.map((p) => p.iso2));
    // Names keep clear of the dots.
    Cartesian3.clone(Cartesian3.ZERO, this.namesFrom);
    this.pins.removeAll();
    const most = Math.max(1, ...pins.map((p) => p.count));
    for (const pin of pins) {
      // The dot is a third of its image; the rest is the light around it.
      const size = 3 * (4.5 + 8.5 * Math.sqrt(pin.count / most));
      const pixels = Math.ceil((size * this.density) / 6) * 6;
      this.pins.add({
        position: Cartesian3.fromDegrees(pin.centroid[0], pin.centroid[1]),
        width: size,
        height: size,
        scaleByDistance: new NearFarScalar(2e6, 1.25, 2.6e7, 0.85),
        translucencyByDistance: PIN_FADES,
        id: { iso2: pin.iso2 } satisfies PickId,
      }).setImage(`pin-${PIN[pin.status].toCssHexString()}-${pixels}`, pinImage(PIN[pin.status], pixels));
    }
    this.render();
  }

  /**
   * One dot per city in the news, in place of the city's own mark. The most common
   * count by far is one, so they start larger than a country's, to be seen and hit.
   */
  setCities(cities: CityPin[]): void {
    this.pinnedCities = cities;
    this.cityPins.removeAll();
    this.inNews = new Map(cities.map(({ key, place: p }) => [key, [p.name, p.lon, p.lat, p.people, p.iso2, ...(p.capital ? [1] : [])] as PlaceRow]));
    const most = Math.max(1, ...cities.map((c) => c.count));
    for (const { key, place, status, count } of cities) {
      const size = 3 * (8 + 6.5 * Math.sqrt((count - 1) / most));
      const pixels = Math.ceil((size * this.density) / 6) * 6;
      this.cityPins.add({
        position: Cartesian3.fromDegrees(place.lon, place.lat),
        width: size,
        height: size,
        translucencyByDistance: CITY_PIN_FADES,
        id: { place: key } satisfies PickId,
      }).setImage(`pin-${PIN[status].toCssHexString()}-${pixels}`, pinImage(PIN[status], pixels));
    }
    // They are named first, so the names are chosen again.
    Cartesian3.clone(Cartesian3.ZERO, this.namesFrom);
    this.render();
  }

  /** Hollow rings, so a quake is never mistaken for a news pin. */
  setQuakes(quakes: Quake[], now: number): void {
    this.shaking = quakes;
    this.shakenAt = now;
    this.rings.removeAll();
    for (const q of quakes) {
      const age = Math.max(0, (now - Date.parse(q.at)) / 86_400_000);
      const strong = q.magnitude >= 6;
      const size = ringSize(q.magnitude);
      const ring = this.rings.add({
        position: Cartesian3.fromDegrees(q.lon, q.lat),
        width: size,
        height: size,
        color: PAPER.withAlpha(CMath.lerp(0.95, 0.4, Math.min(1, age))),
        id: { quake: q.id } satisfies PickId,
      });
      ring.setImage(`ring-${strong}-${size}-${this.density}`, ringImage(strong, size, this.density));
    }
    this.render();
  }

  /** Flames. From afar only of the strongest: every one of them would be a wall of fire across Africa. */
  setFires(fires: Fire[], now: number): void {
    this.burning = fires;
    this.burntAt = now;
    this.flames.removeAll();
    // The strongest come first, and are to lie on top.
    for (const f of [...fires].reverse()) {
      const { size, from } = flameOf(f.mw);
      this.flames.add({
        position: Cartesian3.fromDegrees(f.lon, f.lat),
        width: size,
        height: size,
        color: Color.WHITE.withAlpha(CMath.lerp(1, 0.6, CMath.clamp((now - f.last) / 54_000_000, 0, 1))),
        translucencyByDistance: from ? new NearFarScalar(from * 0.8, 1, from, 0) : undefined,
        scaleByDistance: FLAME_SHRINKS,
        id: { fire: f.id } satisfies PickId,
      }).setImage(`flame-${size}-${this.density}`, flameImage(size, this.density));
    }
    this.render();
  }

  setLayer(layer: Layer, on: boolean): void {
    if (layer === 'night') {
      this.earth.setNight(on);
    } else if (layer === 'quakes') this.rings.show = on;
    else if (layer === 'fires') this.flames.show = on;
    else if (layer === 'names') {
      this.names.show = this.towns.show = this.streets.show = on;
      Cartesian3.clone(Cartesian3.ZERO, this.namesFrom);
      if (on) this.lookNear();
    }
    else {
      this.pins.show = this.cityPins.show = on;
      Cartesian3.clone(Cartesian3.ZERO, this.namesFrom);
    }
    this.render();
  }

  /** Arcs from a country to its co-members and opponents, drawn outwards. */
  drawLines(from: [number, number], targets: Array<{ centroid: [number, number]; kind: 'pact' | 'adversary' }>): void {
    this.clearLines();
    const run = ++this.lineRun;
    const arcs = targets.map((t) => {
      const material = t.kind === 'adversary' ? arcMaterial(INK_RED, 0.7) : arcMaterial(PAPER.withAlpha(0.34), 0.12);
      this.lines.add({
        positions: greatCircleArc(from, t.centroid),
        width: t.kind === 'adversary' ? 1.8 : 1,
        material,
      });
      return material.uniforms as { head: number };
    });

    const started = performance.now();
    const draw = () => {
      if (run !== this.lineRun || this.widget.isDestroyed()) return;
      let done = true;
      arcs.forEach((arc, i) => {
        // Set off one after another, all within the first half second.
        const wait = (i / Math.max(1, arcs.length)) * 450;
        const t = this.reducedMotion ? 1 : CMath.clamp((performance.now() - started - wait) / 1100, 0, 1);
        if (t < 1) done = false;
        arc.head = t === 1 ? 1.01 : 1 - (1 - t) ** 3;
      });
      this.render();
      if (!done) requestAnimationFrame(draw);
    };
    draw();
  }

  clearLines(): void {
    this.lineRun += 1;
    this.lines.removeAll();
    this.render();
  }

  /**
   * Where a place is on screen, in CSS pixels within the canvas. Null when it
   * is on the far side, or so near the edge that a mark there would hang off.
   */
  project([lon, lat]: [number, number]): { x: number; y: number } | null {
    const position = Cartesian3.fromDegrees(lon, lat);
    const camera = this.widget.camera.positionWC;
    const facing = Cartesian3.dot(
      Cartesian3.normalize(position, new Cartesian3()),
      Cartesian3.normalize(camera, new Cartesian3()),
    );
    // Not quite as far as the horizon, where the ground is seen edge on. The
    // horizon closes in on the way down, so what is left out has to as well.
    const horizon = EARTH_RADIUS / Cartesian3.magnitude(camera);
    if (facing < horizon + 0.06 * (1 - horizon)) return null;
    const at = SceneTransforms.worldToWindowCoordinates(this.widget.scene, position);
    return at ? { x: at.x, y: at.y } : null;
  }

  // -------------------------------------------------------------------------
  // Camera
  // -------------------------------------------------------------------------

  /** Height that fits the whole globe in what is not covered, with a margin around it. */
  private homeHeight(): number {
    const { clientWidth: w, clientHeight: h } = this.widget.canvas;
    const free = h - this.below;
    // Less of a margin above a bar, where there is less of everything.
    const across = Math.min(w * 0.88, free * (free < h ? 0.92 : 0.88));
    // From its middle to its edge, and from the middle of the picture to its
    // middle, as slopes: the angles to its top and bottom follow from those.
    const slope = (2 * Math.tan(this.fovy() / 2)) / Math.max(h, 1);
    const [half, up] = [(across / 2) * slope, (this.below / 2) * slope];
    return EARTH_RADIUS / Math.sin((Math.atan(half + up) + Math.atan(half - up)) / 2) - EARTH_RADIUS;
  }

  /** How much of the bottom of the view is under a bar across most of it, in pixels. */
  private below = 0;
  /** Looks at that again, and returns whether it is different. */
  private measureBelow(ease: boolean): boolean {
    this.coveredAt = -Infinity;
    const { clientWidth: w, clientHeight: h } = this.widget.canvas;
    const bars = this.covered().filter(([, y, half]) => half * 2 > w / 2 && y > h / 2);
    const below = bars.length ? h - Math.min(...bars.map(([, y, , tall]) => y - tall!)) : 0;
    if (Math.abs(below - this.below) < 1) return false;
    this.below = below;
    this.rig.raise(below / 2, ease);
    return true;
  }

  /** Height at which a place this many degrees across fills most of the view. */
  private heightFor(degreesWide: number, degreesHigh: number): number {
    const { clientWidth: w, clientHeight: h } = this.widget.canvas;
    const free = h - this.below;
    const focal = h / 2 / Math.tan(this.fovy() / 2);
    const fit = (degrees: number, pixels: number) => {
      const angle = CMath.toRadians(Math.min(100, degrees)) / 2;
      return EARTH_RADIUS * ((focal * Math.sin(angle)) / (pixels / 2) - (1 - Math.cos(angle)));
    };
    return CMath.clamp(Math.max(fit(degreesWide, w * 0.68), fit(degreesHigh, free * (free < h ? 0.8 : 0.66))), CLOSEST_COUNTRY, this.homeHeight() * 0.86);
  }

  private frameHome(): void {
    const height = this.homeHeight();
    this.rig.setHighest(height * 1.5);
    this.rig.jump({ lon: CMath.toRadians(HOME[0]), lat: CMath.toRadians(HOME[1]), height });
  }

  /** Fits what is framed to a view that changed size. */
  private reframe(ease: boolean): void {
    const home = this.homeHeight();
    this.rig.setHighest(home * 1.5);
    if (!this.framed) return;
    const to = this.framed === 'home' ? { ...this.rig.view, height: home } : this.viewOf(this.framed);
    if (ease) this.rig.settle(to);
    else this.rig.jump(to);
  }

  /** Back to the whole globe, facing whichever way it already faces. */
  goHome(): void {
    this.framed = 'home';
    this.rig.fly({ lon: this.rig.view.lon, lat: CMath.toRadians(HOME[1]), height: this.homeHeight() });
    this.rig.idle(true);
  }

  /** Holds the idle turn while the reader is busy elsewhere, so that all of the computer is theirs. */
  rest(on: boolean): void {
    this.rig.pause(on);
  }

  /** So much further south that a point is in the middle of what is left above a bar, where the camera does not lean enough for that. */
  private lowered(height: number): number {
    const focal = this.widget.canvas.clientHeight / 2 / Math.tan(this.fovy() / 2);
    return ((this.below / 2 - this.rig.raised(height)) * height) / focal / EARTH_RADIUS;
  }

  private viewOf(framed: Framed): View {
    if ('height' in framed) {
      const { lon, lat, height } = framed;
      return { lon: CMath.toRadians(lon), lat: CMath.clamp(CMath.toRadians(lat) - this.lowered(height), -1.4, 1.4), height };
    }
    const { bbox, centroid } = framed;
    const [west, south, east, north] = bbox;
    const wide = (east - west + 360) % 360;
    const middle = (north + south) / 2;
    // Russia, the United States and others whose outlying parts reach most of
    // the way round are framed on the middle of the country itself.
    const spread = wide > 90;
    const height = this.heightFor((spread ? 70 : wide) * Math.cos(CMath.toRadians(middle)), Math.min(60, north - south));
    return {
      lon: CMath.negativePiToPi(CMath.toRadians(spread ? centroid[0] : west + wide / 2)),
      lat: CMath.clamp(CMath.toRadians(spread ? centroid[1] : middle) - this.lowered(height), -1.4, 1.4),
      height,
    };
  }

  /** Frames a country by its size, so Russia and Monaco both fill the view. */
  flyTo(bbox: [number, number, number, number], centroid: [number, number]): void {
    this.leaveHome();
    this.framed = { bbox, centroid };
    this.rig.fly(this.viewOf(this.framed));
  }

  /** Goes to a city, near enough to see the whole of it and what lies round it, or no nearer than now. */
  visit({ lon, lat, people }: Place, asHigh = false): void {
    this.leaveHome();
    const height = Math.min(this.rig.view.height, asHigh ? Infinity : CMath.clamp(4e4 * (people / 100) ** 0.35, 2.5e4, 2e5));
    this.framed = { lon, lat, height };
    this.rig.fly(this.viewOf(this.framed));
  }

  /** Moves to a point, coming no closer than a regional view. */
  lookAt([lon, lat]: [number, number]): void {
    this.leaveHome();
    this.rig.fly({ lon: CMath.toRadians(lon), lat: CMath.toRadians(lat), height: Math.min(this.rig.view.height, 5_500_000) });
  }

  zoom(direction: 1 | -1, small = false): void {
    this.rig.zoomBy((small ? 0.9 : 0.56) ** direction, this.middleShown());
  }

  /** Zooms for as long as a button is held; 0 lets go. */
  holdZoom(direction: 1 | -1 | 0): void {
    this.rig.hold(direction * -1.5, this.middleShown());
  }

  /** The middle of what is not under a bar, which is where a city or a country was put. */
  private middleShown(): { x: number; y: number } | undefined {
    const { clientWidth, clientHeight } = this.widget.canvas;
    return this.below ? { x: clientWidth / 2, y: (clientHeight - this.below) / 2 } : undefined;
  }

  pan(right: number, up: number): void {
    this.rig.panBy(right, up);
  }

  private leaveHome(): void {
    this.framed = null;
    this.rig.idle(false);
  }

  /** Whether a place is in view, or the globe is free to turn to it. */
  canShow(at: [number, number]): boolean {
    return this.rig.idling || this.project(at) !== null;
  }

  /**
   * Turns an idle globe to face somewhere news just arrived from. Once the
   * reader has taken hold of it, it stays where they put it.
   */
  turnTowards([lon]: [number, number]): void {
    this.rig.face(CMath.toRadians(lon));
  }

  // -------------------------------------------------------------------------
  // Pointer
  // -------------------------------------------------------------------------

  private pick(at: Cartesian2, reach: number): PickId | null {
    const country = this.countryAt(at.x, at.y);
    // A street's name leads nowhere: what is under it is what was meant.
    const { show } = this.streets;
    this.streets.show = false;
    // On land it has to be on the mark, or no small country next to one could be opened.
    const wide = country ? 3 : reach;
    const id: unknown = (this.widget.scene.pick(at, wide, wide) as { id?: unknown } | undefined)?.id;
    this.streets.show = show;
    if (id && typeof id === 'object' && ('iso2' in id || 'quake' in id || 'fire' in id || 'place' in id)) return id as PickId;
    if (country) return { iso2: country };
    // An island may be smaller than what points at it.
    for (let off = 2; off <= reach / 2; off += 2) {
      for (let turn = 0; turn < 8; turn++) {
        const near = this.countryAt(at.x + off * Math.cos((turn * Math.PI) / 4), at.y + off * Math.sin((turn * Math.PI) / 4));
        if (near) return { iso2: near };
      }
    }
    return null;
  }

  private countryAt(x: number, y: number): string | null {
    const { camera } = this.widget;
    const ground = camera.pickEllipsoid(new Cartesian2(x, y), undefined, new Cartesian3());
    const at = ground && Cartographic.fromCartesian(ground);
    return at ? this.land.whose(CMath.toDegrees(at.longitude), CMath.toDegrees(at.latitude)) : null;
  }

  private tap(x: number, y: number): void {
    // A fingertip covers more than a cursor does.
    const hit = this.pick(new Cartesian2(x, y), this.opts.lowDetail ? 17 : 7);
    if (hit && 'quake' in hit) this.opts.onPickQuake(hit.quake);
    else if (hit && 'fire' in hit) this.opts.onPickFire(hit.fire);
    else if (hit && 'place' in hit) this.opts.onPickPlace(hit.place);
    else this.opts.onPickCountry(hit?.iso2 ?? null);
  }

  private installHover(): void {
    const { canvas } = this.widget;
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const box = canvas.getBoundingClientRect();
      this.pointer = new Cartesian2(e.clientX - box.left, e.clientY - box.top);
      this.pointerStale = true;
    });
    canvas.addEventListener('pointerleave', () => {
      this.pointer = null;
      this.pointerStale = false;
      this.point(null);
    });
  }

  private hover(): void {
    this.pointerStale = false;
    const hit = this.pointer && this.pick(this.pointer, 7);
    this.point(hit ?? null);
  }

  /** Marks what is under the pointer, or what a list says should be marked. */
  point(hit: PickId | null, onGlobe = true): void {
    if (onGlobe) this.widget.canvas.style.cursor = hit ? 'pointer' : '';
    const iso2 = !hit ? null : 'place' in hit ? (this.inNews.get(hit.place)?.[4] ?? null) : 'iso2' in hit ? hit.iso2 : null;
    if (this.hovered !== iso2) {
      this.hovered = iso2;
      this.repaint();
    }
    if (onGlobe) this.opts.onHover(hit && this.pointer ? { ...hit, x: this.pointer.x, y: this.pointer.y } : null);
  }
}

/** Colour `a` laid over colour `b`, as one colour. */
function over(a: Color, b: Color): Color {
  const alpha = a.alpha + b.alpha * (1 - a.alpha);
  const mix = (x: number, y: number) => (x * a.alpha + y * b.alpha * (1 - a.alpha)) / alpha;
  return new Color(mix(a.red, b.red), mix(a.green, b.green), mix(a.blue, b.blue), alpha);
}

/** As many as are drawn beyond two to a CSS pixel. */
const MOST_PIXELS = 3e6;
/** Device pixels to a CSS one, at the least, on a computer that cannot keep up. */
const LEAST_DENSITY = 0.5;

/** A dot with light around it, and a little shadow so it reads over desert and ice. */
const pinImages = new Map<string, HTMLCanvasElement>();
function pinImage(colour: Color, pixels: number): HTMLCanvasElement {
  const key = `${colour.toCssHexString()}-${pixels}`;
  const drawn = pinImages.get(key);
  if (drawn) return drawn;
  const canvas = document.createElement('canvas');
  pinImages.set(key, canvas);
  canvas.width = canvas.height = pixels;
  const ctx = canvas.getContext('2d')!;
  // Laid out on a square of 144.
  ctx.scale(pixels / 144, pixels / 144);
  const disc = (radius: number, stops: Array<[number, string]>) => {
    const fill = ctx.createRadialGradient(72, 72, 0, 72, 72, radius);
    for (const [at, c] of stops) fill.addColorStop(at, c);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(72, 72, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  disc(50, [[0.4, 'rgba(0, 0, 0, 0.62)'], [1, 'rgba(0, 0, 0, 0)']]);
  disc(70, [[0.3, colour.withAlpha(0.42).toCssColorString()], [0.62, colour.withAlpha(0.14).toCssColorString()], [1, colour.withAlpha(0).toCssColorString()]]);
  ctx.fillStyle = colour.toCssHexString();
  ctx.beginPath();
  ctx.arc(72, 72, 23, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}

/** From further off the globe is smaller, most of all on a phone. */
const FLAME_SHRINKS = new NearFarScalar(1.4e7, 1, 4e7, 0.55);
/** Side of a flame in CSS pixels by the megawatts of a fire, and from how near it is shown. */
const flameOf = (mw: number): { size: number; from: number } =>
  mw >= 2000 ? { size: 24, from: 0 } : mw >= 1000 ? { size: 20, from: 0 } : mw >= 500 ? { size: 17, from: 1.4e7 } : { size: 15, from: 8e6 };

/** A flame, edged in black so that it stands off the desert as well as the sea. */
function flameImage(size: number, density: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.round(size * density);
  const ctx = canvas.getContext('2d')!;
  ctx.scale((size * density) / 16, (size * density) / 16);
  const outer = new Path2D(FLAME);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
  ctx.stroke(outer);
  const heat = ctx.createLinearGradient(0, 2, 0, 15);
  heat.addColorStop(0, '#ff5a1f');
  heat.addColorStop(1, '#ffb02e');
  ctx.fillStyle = heat;
  ctx.fill(outer);
  ctx.fillStyle = '#fff1c4';
  ctx.fill(new Path2D(FLAME_HEART));
  return canvas;
}

/** Side of a quake's ring in CSS pixels. Each whole magnitude is a clear step up. */
const ringSize = (magnitude: number): number => Math.round(CMath.clamp(12 + (magnitude - 4.5) * 11, 12, 60));

/** A ring, or two for a strong quake. The line is the same weight at every size. */
function ringImage(double: boolean, size: number, density: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.round(size * density);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(density, density);
  const outer = size / 2 - 1.7;
  for (const radius of double ? [outer, outer * 0.56] : [outer]) {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, radius, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
  return canvas;
}

/**
 * A great-circle arc bowed outward from the surface, so it reads as a
 * connection over the globe. The bow grows with distance.
 */
function greatCircleArc(a: [number, number], b: [number, number], samples = 64): Cartesian3[] {
  const from = Cartesian3.normalize(Cartesian3.fromDegrees(a[0], a[1]), new Cartesian3());
  const to = Cartesian3.normalize(Cartesian3.fromDegrees(b[0], b[1]), new Cartesian3());
  const angle = Cartesian3.angleBetween(from, to);
  if (angle < 1e-6) return [Cartesian3.fromDegrees(a[0], a[1]), Cartesian3.fromDegrees(a[0], a[1], 1)];

  const peak = Math.min(1_600_000, 120_000 + angle * 900_000);
  return Array.from({ length: samples + 1 }, (_, i) => {
    const f = i / samples;
    const wa = Math.sin((1 - f) * angle) / Math.sin(angle);
    const wb = Math.sin(f * angle) / Math.sin(angle);
    const direction = new Cartesian3(from.x * wa + to.x * wb, from.y * wa + to.y * wb, from.z * wa + to.z * wb);
    return Cartesian3.multiplyByScalar(direction, EARTH_RADIUS + Math.sin(f * Math.PI) * peak, direction);
  });
}

