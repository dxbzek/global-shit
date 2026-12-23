import {
  Appearance,
  ArcType,
  ArcGisMapServerImageryProvider,
  BillboardCollection,
  BlendingState,
  buildModuleUrl,
  Cartesian2,
  Cartesian3,
  Cesium3DTileset,
  CesiumWidget,
  Color,
  ColorGeometryInstanceAttribute,
  createWorldImageryAsync,
  createWorldTerrainAsync,
  DirectionalLight,
  DynamicAtmosphereLightingType,
  EllipsoidTerrainProvider,
  GeometryInstance,
  HorizontalOrigin,
  Ion,
  LabelCollection,
  LabelStyle,
  Material,
  Math as CMath,
  NearFarScalar,
  PerInstanceColorAppearance,
  PolygonGeometry,
  PolygonHierarchy,
  PolylineCollection,
  PolylineColorAppearance,
  PolylineGeometry,
  PolylineMaterialAppearance,
  Primitive,
  SceneMode,
  SceneTransforms,
  TileMapServiceImageryProvider,
  VerticalOrigin,
  type ImageryProvider,
  type Label,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { Quake, StatusId } from '../../shared/live';
import { shortName } from './names';
import { earthMaterial, Halo, lightCities, sunDirection } from './earth';
import { Rig, type View } from './rig';

/**
 * The globe.
 *
 * Everything on it is a batched primitive rather than a Cesium entity: one for
 * country fills, one for borders, one each for pins, quakes and names. A status
 * change is then a colour attribute write, not a rebuild of 235 polygons, and
 * scenes are only rendered when something moved, so a page left open on a
 * second screen does not keep the GPU busy.
 */

export type ImagerySource = 'esri' | 'ion' | 'google3d';
export type Layer = 'night' | 'quakes' | 'names' | 'pins';

/*
 * Status fills, in the same print tones the interface uses. Alpha stays low
 * because the imagery has to read through them.
 *
 * "No data" is nearly but not quite transparent: a fragment with an alpha of
 * exactly zero is discarded, and the country could not be clicked.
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
  unknown: Color.fromCssColorString('#ede8e0').withAlpha(0.3),
};
/** Laid over every other country while one is open, so the eye goes to it. */
const VEIL = Color.BLACK.withAlpha(0.46);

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
/** Where the globe faces on arrival, in degrees. */
const HOME: [number, number] = [18, 20];
/**
 * Fills and borders are see-through but drawn in the opaque pass, which keeps
 * them in the order they were added and under every name, pin and arc. Among
 * translucent things Cesium sorts by distance, and coastlines won. It writes
 * depth for anything opaque, which would cut the pins in half, hence the
 * override.
 */
function underlay<T extends Appearance>(appearance: T): T {
  appearance.getRenderState = () => ({
    depthTest: { enabled: true },
    depthMask: false,
    blending: BlendingState.ALPHA_BLEND,
  });
  return appearance;
}

/**
 * Borders thin out towards the edge of the globe, where they are seen side-on
 * and crowd into a bright rim. Everything else is Cesium's own shader.
 */
function borderAppearance(): PolylineColorAppearance {
  const { vertexShaderSource } = new PolylineColorAppearance({ translucent: false });
  return new PolylineColorAppearance({
    translucent: false,
    vertexShaderSource: vertexShaderSource.replace(
      'v_color = color;',
      `v_color = color;
    vec3 at = position3DHigh + position3DLow;
    v_color.a *= smoothstep(0.0, 0.42, dot(normalize(czm_viewerPositionWC - at), normalize(at)));`,
    ),
  });
}

const NAME_FONT = '500 12px Archivo, sans-serif';
/** Pixels between a country's centre and its name. */
const NAME_DROP = 10;
/** Seconds a name takes to come or go. */
const NAME_FADE = 0.22;

/** A paper line with a soft edge, drawn round the open country. */
const outlineMaterial = (): Material =>
  new Material({
    fabric: {
      type: 'WorldPulseOutline',
      uniforms: { ink: PAPER },
      source: `
czm_material czm_getMaterial(czm_materialInput here) {
  czm_material material = czm_getDefaultMaterial(here);
  float off = abs(here.st.t - 0.5) * 2.0;
  material.diffuse = ink.rgb;
  material.alpha = max(1.0 - smoothstep(0.16, 0.34, off), pow(1.0 - off, 2.0) * 0.32);
  return material;
}`,
    },
    translucent: true,
  });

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
export type PickId = { iso2: string } | { quake: string };

export interface GlobeCountry {
  iso2: string;
  name: string;
  centroid: [number, number];
  bbox: [number, number, number, number];
}

export interface GlobeOptions {
  container: HTMLElement;
  /** Where data providers are credited. Their terms require it to be visible. */
  credits: HTMLElement;
  /** Lighter 110m geometry on small screens, 50m on desktop. */
  lowDetail: boolean;
  reducedMotion: boolean;
  imagery: ImagerySource;
  ionToken?: string | null;
  googleKey?: string | null;
  onPickCountry: (iso2: string | null) => void;
  onPickQuake: (id: string) => void;
  onHover: (hit: { iso2?: string; quake?: string; x: number; y: number } | null) => void;
  /** Satellite tiles cannot load. The built-in map underneath still shows. */
  onImageryError: (message: string) => void;
}

interface CountryShape {
  iso2: string;
  polygons: Cartesian3[][][];
}

export class Globe {
  readonly widget: CesiumWidget;
  private readonly reducedMotion: boolean;
  private fills: Primitive | null = null;
  private borders: Primitive | null = null;
  private outline: Primitive | null = null;
  private shapes = new Map<string, CountryShape>();
  /** Instance ids per country, so its colour can be found again. */
  private fillIds = new Map<string, string[]>();
  private borderIds = new Map<string, string[]>();
  private statuses = new Map<string, StatusId>();
  private painted = new Map<string, string>();
  private selected: string | null = null;
  private hovered: string | null = null;
  private readonly pins: BillboardCollection;
  private readonly rings: BillboardCollection;
  private readonly names: LabelCollection;
  /** Largest country first, which is the order names are given room in. */
  private nameInfo: Array<{ label: Label; position: Cartesian3; normal: Cartesian3; metres: number; width: number; wanted: boolean; alpha: number }> = [];
  private readonly namesFrom = new Cartesian3();
  private namesWidth = 0;
  private readonly lines: PolylineCollection;
  private readonly earth: Material;
  private readonly halo: Halo;
  private sun = sunDirection(new Date());
  private readonly rig: Rig;
  private tileset: Cesium3DTileset | null = null;
  /** What the camera is framing, so it can be framed again when the room for it changes. */
  private framed: 'home' | { bbox: [number, number, number, number]; centroid: [number, number] } | null = 'home';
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
      // Flat ellipsoid by default; real terrain needs an Ion token and costs
      // bandwidth that buys little at the zoom levels this app uses.
      terrainProvider: new EllipsoidTerrainProvider(),
      creditContainer: opts.credits,
      requestRenderMode: true,
      maximumRenderTimeChange: Infinity,
      useBrowserRecommendedResolution: false,
      orderIndependentTranslucency: false,
      contextOptions: { webgl: { alpha: true, powerPreference: 'high-performance' } },
    });

    const { scene } = this.widget;
    // Full sharpness up to 2x. A phone at 3x would draw 2.25 times the pixels
    // for a difference nobody can see.
    this.widget.resolutionScale = Math.min(1, 2 / (window.devicePixelRatio || 1));

    scene.backgroundColor = Color.TRANSPARENT;
    scene.globe.baseColor = Color.fromCssColorString('#12110f');
    // Air at the edge of the globe, lit from where the sun is.
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.brightnessShift = -0.28;
      scene.skyAtmosphere.saturationShift = -0.05;
    }
    scene.atmosphere.dynamicLighting = DynamicAtmosphereLightingType.SCENE_LIGHT;
    if (scene.skyBox) scene.skyBox.show = false;
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    scene.globe.showGroundAtmosphere = false;
    scene.fog.enabled = false;
    scene.globe.enableLighting = false;
    scene.highDynamicRange = false;
    // Finer imagery than the default, and enough of it kept that turning back
    // the way you came does not load it again.
    scene.globe.maximumScreenSpaceError = opts.lowDetail ? 2 : 1.5;
    scene.globe.tileCacheSize = 320;
    scene.globe.preloadSiblings = !opts.lowDetail;

    // The engine's own controls glide only after a very quick drag and zoom in
    // steps, so the camera is moved by the rig instead.
    scene.screenSpaceCameraController.enableInputs = false;

    this.halo = new Halo(scene.primitives.add(new BillboardCollection({ scene })));
    this.earth = earthMaterial(new Date());
    scene.globe.material = this.earth;
    const lights = opts.lowDetail ? 'city-lights-small.webp' : 'city-lights.webp';
    lightCities(this.earth, new URL(`data/${lights}`, document.baseURI).href).then(
      () => this.render(),
      () => {
        // Night is then simply dark.
      },
    );

    this.lines = scene.primitives.add(new PolylineCollection());
    this.pins = scene.primitives.add(new BillboardCollection({ scene }));
    this.rings = scene.primitives.add(new BillboardCollection({ scene }));
    this.names = scene.primitives.add(new LabelCollection({ scene }));

    const canvas = this.widget.canvas;
    this.rig = new Rig(
      {
        surface: canvas,
        focal: () => canvas.clientHeight / 2 / Math.tan(this.fovy() / 2),
        apply: (view) => this.aim(view),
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
    new ResizeObserver(() => {
      this.widget.resize();
      this.reframe(sized);
      sized = true;
      this.render();
    }).observe(opts.container);
  }

  private fovy(): number {
    return (this.widget.camera.frustum as { fovy?: number }).fovy ?? CMath.PI_OVER_THREE;
  }

  private aim(view: View): void {
    this.widget.camera.setView({ destination: Cartesian3.fromRadians(view.lon, view.lat, view.height) });
    this.halo.update(this.widget.camera, this.sun);
    const step = Math.round(CMath.clamp(Math.log(2.4e7 / view.height) / Math.log(2.4e7 / 2e6), 0, 1) * 5);
    if (step !== this.borderStep) {
      this.borderStep = step;
      this.repaint();
    }
  }

  private ticked = 0;
  private wasBusy = false;
  private tick(): void {
    const now = performance.now();
    const { busy } = this.rig;
    // The idle turn is so slow that half the frames look the same as all of them.
    if (!busy && !this.wasBusy && this.rig.idling && now - this.ticked < 30) return;
    const dt = Math.min(0.06, (now - this.ticked) / 1000);
    this.ticked = now;
    if (this.rig.step(now)) this.render();
    if (this.fadeNames(dt)) this.render();
    // What is under the pointer is only worked out once the globe holds still:
    // doing it is a render of its own, and mid-drag it cost every other frame.
    if (busy && this.hovered !== null) this.point(null);
    if (this.wasBusy && !busy) this.pointerStale = true;
    this.wasBusy = busy;
    if (!busy && this.pointerStale) this.hover();
  }

  render(): void {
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
      provider.errorEvent.addEventListener((e: { message?: string }) => this.imageryDown(e.message ?? 'tile request failed'));
      const layer = layers.addImageryProvider(provider, 1);
      layer.brightness = 0.78;
      layer.saturation = 0.62;
      layer.contrast = 1.1;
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
    const sun = sunDirection(new Date());
    this.sun = sun;
    this.halo.update(this.widget.camera, sun);
    (this.earth.uniforms as { sunWC: Cartesian3 }).sunWC = sun;
    this.widget.scene.light = new DirectionalLight({ direction: Cartesian3.negate(sun, new Cartesian3()) });
    this.render();
  }

  // -------------------------------------------------------------------------
  // Countries
  // -------------------------------------------------------------------------

  async loadCountries(countries: GlobeCountry[], statuses: Map<string, StatusId>): Promise<void> {
    this.statuses = statuses;
    // Resolved against the document rather than the origin root, so the app
    // also works when it is served from a sub-path.
    const file = this.opts.lowDetail ? 'countries-110m.geojson' : 'countries-50m.geojson';
    const res = await fetch(new URL(`data/${file}`, document.baseURI));
    if (!res.ok) throw new Error(`country borders: HTTP ${res.status}`);
    const { features } = (await res.json()) as {
      features: Array<{
        properties: { iso2: string };
        geometry: { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
      }>;
    };

    const fills: GeometryInstance[] = [];
    const borders: GeometryInstance[] = [];
    for (const { properties, geometry } of features) {
      const iso2 = properties.iso2;
      const status = statuses.get(iso2) ?? 'unknown';
      const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      const shape = this.shapes.get(iso2) ?? { iso2, polygons: [] };
      this.shapes.set(iso2, shape);

      for (const polygon of polygons) {
        const rings = polygon.map((ring) => ring.map(([lon, lat]) => Cartesian3.fromDegrees(lon!, lat!)));
        const [outer, ...holes] = rings;
        if (!outer) continue;
        shape.polygons.push(rings);

        fills.push(
          new GeometryInstance({
            id: this.instanceId(this.fillIds, iso2),
            geometry: new PolygonGeometry({
              polygonHierarchy: new PolygonHierarchy(outer, holes.map((h) => new PolygonHierarchy(h))),
              vertexFormat: PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
            }),
            attributes: { color: ColorGeometryInstanceAttribute.fromColor(FILL[status]) },
          }),
        );
        for (const ring of rings) {
          borders.push(
            new GeometryInstance({
              id: this.instanceId(this.borderIds, iso2),
              geometry: new PolylineGeometry({
                positions: ring,
                width: 1.1,
                arcType: ArcType.NONE,
                vertexFormat: PolylineColorAppearance.VERTEX_FORMAT,
              }),
              attributes: { color: ColorGeometryInstanceAttribute.fromColor(BORDER[status]) },
            }),
          );
        }
      }
      this.painted.set(iso2, status);
    }

    const { primitives } = this.widget.scene;
    // Added at the bottom, so pins, names and lines draw over them.
    this.fills = primitives.add(
      new Primitive({
        geometryInstances: fills,
        appearance: underlay(new PerInstanceColorAppearance({ flat: true, translucent: false })),
      }),
      0,
    );
    this.borders = primitives.add(
      new Primitive({
        geometryInstances: borders,
        appearance: underlay(borderAppearance()),
        allowPicking: false,
      }),
      1,
    );
    this.addNames(countries);
    // A country can be opened from its link before its shape has arrived.
    const waiting = this.selected;
    if (waiting) {
      this.selected = null;
      this.select(waiting);
    }

    // Geometry is built in workers; keep rendering until both are on screen.
    const settle = window.setInterval(() => {
      this.render();
      if (this.fills?.ready && this.borders?.ready) {
        window.clearInterval(settle);
        this.repaint();
        this.render();
      }
    }, 100);
  }

  private instanceId(ids: Map<string, string[]>, iso2: string): string {
    const list = ids.get(iso2) ?? [];
    ids.set(iso2, list);
    const id = `${iso2}:${list.length}`;
    list.push(id);
    return id;
  }

  setStatuses(statuses: Map<string, StatusId>): void {
    this.statuses = statuses;
    this.repaint();
  }

  /** Writes the colour of every country whose look changed. */
  private repaint(): void {
    if (!this.fills?.ready || !this.borders?.ready) return;
    for (const iso2 of this.shapes.keys()) {
      const status = this.statuses.get(iso2) ?? 'unknown';
      const veiled = this.selected !== null && this.shapes.has(this.selected) && iso2 !== this.selected;
      const hovered = iso2 === this.hovered;
      const look = `${status}${hovered ? '+hover' : ''}${veiled ? '+veil' : ''}${status === 'unknown' ? this.borderStep : ''}`;
      if (this.painted.get(iso2) === look) continue;
      this.painted.set(iso2, look);

      let fill = FILL[status];
      if (veiled) fill = over(VEIL, fill);
      if (hovered) fill = over(PAPER.withAlpha(0.17), fill);
      let border = BORDER[status];
      // From far off, small islands are nearly all border, and used to glare.
      if (status === 'unknown') border = border.withAlpha(0.15 + 0.045 * this.borderStep);
      if (veiled) border = border.withAlpha(border.alpha * 0.6);
      const write = (primitive: Primitive, ids: string[] | undefined, colour: Color) => {
        for (const id of ids ?? []) {
          const attributes = primitive.getGeometryInstanceAttributes(id) as { color: Uint8Array } | undefined;
          if (attributes) attributes.color = ColorGeometryInstanceAttribute.toValue(colour);
        }
      };
      write(this.fills, this.fillIds.get(iso2), fill);
      write(this.borders, this.borderIds.get(iso2), border);
    }
    this.render();
  }

  private addNames(countries: GlobeCountry[]): void {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = NAME_FONT;
    this.nameInfo = countries
      .map((c) => {
        const [west, south, east, north] = c.bbox;
        const wide = ((east - west + 360) % 360) * Math.cos(CMath.toRadians((north + south) / 2));
        const position = Cartesian3.fromDegrees(c.centroid[0], c.centroid[1]);
        return {
          position,
          normal: Cartesian3.normalize(position, new Cartesian3()),
          metres: Math.max(wide, (north - south) * 0.8) * 111_000,
          width: ctx.measureText(shortName(c.iso2, c.name)).width,
          wanted: false,
          alpha: 0,
          label: this.names.add({
            position,
            show: false,
            text: shortName(c.iso2, c.name),
            font: NAME_FONT,
            fillColor: PAPER.withAlpha(0),
            outlineColor: Color.BLACK.withAlpha(0),
            outlineWidth: 3,
            style: LabelStyle.FILL_AND_OUTLINE,
            horizontalOrigin: HorizontalOrigin.CENTER,
            verticalOrigin: VerticalOrigin.TOP,
            // Below the centre point, which is where the country's pin sits.
            pixelOffset: new Cartesian2(0, NAME_DROP),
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
    if (Cartesian3.equalsEpsilon(at, this.namesFrom, 0, 2000) && canvas.clientWidth === this.namesWidth) return;
    Cartesian3.clone(at, this.namesFrom);
    this.namesWidth = canvas.clientWidth;

    const scale = canvas.clientHeight / (2 * Math.tan(this.fovy() / 2));
    const toCamera = new Cartesian3();
    const taken: Array<[number, number, number]> = [];
    for (const name of this.nameInfo) {
      const { position, normal, metres, width, wanted } = name;
      Cartesian3.subtract(at, position, toCamera);
      const distance = Cartesian3.magnitude(toCamera);
      const facing = Cartesian3.dot(toCamera, normal) / distance;
      // A name already up is kept a little longer, so it does not flicker.
      const room = (metres * scale) / distance > width * (wanted ? 0.78 : 0.9);
      let show = room && facing > (wanted ? 0.36 : 0.42);
      if (show) {
        const p = SceneTransforms.worldToWindowCoordinates(scene, position);
        const half = width / 2 + 5;
        show = p !== undefined && !taken.some(([x, y, h]) => Math.abs(x - p.x) < h + half && Math.abs(y - p.y) < 17);
        if (show) taken.push([p!.x, p!.y, half]);
      }
      name.wanted = show;
    }
  }

  /** Brings names in and out gently. Returns whether any is still on its way. */
  private fadeNames(dt: number): boolean {
    let moved = false;
    for (const name of this.nameInfo) {
      const to = name.wanted ? 1 : 0;
      if (name.alpha === to) continue;
      const step = this.reducedMotion ? 1 : dt / NAME_FADE;
      name.alpha = to ? Math.min(1, name.alpha + step) : Math.max(0, name.alpha - step);
      name.label.show = name.alpha > 0;
      name.label.fillColor = PAPER.withAlpha(0.92 * name.alpha);
      name.label.outlineColor = Color.BLACK.withAlpha(0.72 * name.alpha);
      moved = true;
    }
    return moved;
  }

  select(iso2: string | null): void {
    if (this.selected === iso2) return;
    this.selected = iso2;
    const { primitives } = this.widget.scene;
    if (this.outline) primitives.remove(this.outline);
    this.outline = null;

    // A fine paper line round it, and a veil over everywhere else. Filling the
    // country would hide the imagery and the status colour, which are what the
    // reader came to see.
    const shape = iso2 ? this.shapes.get(iso2) : undefined;
    if (shape) {
      this.outline = primitives.add(
        new Primitive({
          geometryInstances: shape.polygons.flat().map(
            (ring) =>
              new GeometryInstance({
                geometry: new PolylineGeometry({
                  positions: ring,
                  width: 9,
                  arcType: ArcType.NONE,
                  vertexFormat: PolylineMaterialAppearance.VERTEX_FORMAT,
                }),
              }),
          ),
          appearance: new PolylineMaterialAppearance({ material: outlineMaterial(), translucent: true }),
          allowPicking: false,
          asynchronous: false,
        }),
        2,
      );
    }
    this.repaint();
    this.render();
  }

  // -------------------------------------------------------------------------
  // News and earthquakes
  // -------------------------------------------------------------------------

  /** One dot per country in the news, its area in proportion to the stories. */
  setPins(pins: Array<{ iso2: string; centroid: [number, number]; status: StatusId; count: number }>): void {
    this.pins.removeAll();
    const most = Math.max(1, ...pins.map((p) => p.count));
    for (const pin of pins) {
      this.pins.add({
        position: Cartesian3.fromDegrees(pin.centroid[0], pin.centroid[1]),
        // The dot is a third of its image; the rest is the light around it.
        width: 3 * (4.5 + 8.5 * Math.sqrt(pin.count / most)),
        height: 3 * (4.5 + 8.5 * Math.sqrt(pin.count / most)),
        scaleByDistance: new NearFarScalar(2e6, 1.25, 2.6e7, 0.85),
        id: { iso2: pin.iso2 } satisfies PickId,
      }).setImage(`pin-${PIN[pin.status].toCssHexString()}`, pinImage(PIN[pin.status]));
    }
    this.render();
  }

  /** Hollow rings, so a quake is never mistaken for a news pin. */
  setQuakes(quakes: Quake[], now: number): void {
    this.rings.removeAll();
    for (const q of quakes) {
      const age = Math.max(0, (now - Date.parse(q.at)) / 86_400_000);
      const strong = q.magnitude >= 6;
      const ring = this.rings.add({
        position: Cartesian3.fromDegrees(q.lon, q.lat),
        width: ringSize(q.magnitude),
        height: ringSize(q.magnitude),
        color: PAPER.withAlpha(CMath.lerp(0.95, 0.4, Math.min(1, age))),
        id: { quake: q.id } satisfies PickId,
      });
      ring.setImage(strong ? 'ring-double' : 'ring', ringImage(strong));
    }
    this.render();
  }

  setLayer(layer: Layer, on: boolean): void {
    if (layer === 'night') {
      (this.earth.uniforms as { night: number }).night = on ? 1 : 0;
    } else if (layer === 'quakes') this.rings.show = on;
    else if (layer === 'names') {
      this.names.show = on;
      Cartesian3.clone(Cartesian3.ZERO, this.namesFrom);
    }
    else this.pins.show = on;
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
        width: t.kind === 'adversary' ? 2 : 1.2,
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
    if (facing < EARTH_RADIUS / Cartesian3.magnitude(camera) + 0.04) return null;
    const at = SceneTransforms.worldToWindowCoordinates(this.widget.scene, position);
    return at ? { x: at.x, y: at.y } : null;
  }

  // -------------------------------------------------------------------------
  // Camera
  // -------------------------------------------------------------------------

  /** Height that fits the whole globe in the canvas with a margin around it. */
  private homeHeight(): number {
    const { clientWidth: w, clientHeight: h } = this.widget.canvas;
    const half = Math.tan(this.fovy() / 2) * Math.min(1, w / Math.max(h, 1));
    return EARTH_RADIUS / Math.sin(Math.atan(half * 0.88)) - EARTH_RADIUS;
  }

  /** Height at which a place this many degrees across fills most of the view. */
  private heightFor(degreesWide: number, degreesHigh: number): number {
    const { clientWidth: w, clientHeight: h } = this.widget.canvas;
    const focal = h / 2 / Math.tan(this.fovy() / 2);
    const fit = (degrees: number, pixels: number) => {
      const angle = CMath.toRadians(Math.min(100, degrees)) / 2;
      return EARTH_RADIUS * ((focal * Math.sin(angle)) / (pixels / 2) - (1 - Math.cos(angle)));
    };
    return CMath.clamp(Math.max(fit(degreesWide, w * 0.68), fit(degreesHigh, h * 0.66)), 420_000, this.homeHeight() * 0.86);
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

  private viewOf({ bbox, centroid }: { bbox: [number, number, number, number]; centroid: [number, number] }): View {
    const [west, south, east, north] = bbox;
    const wide = (east - west + 360) % 360;
    const middle = (north + south) / 2;
    // Russia, the United States and others whose outlying parts reach most of
    // the way round are framed on the middle of the country itself.
    const spread = wide > 90;
    return {
      lon: CMath.negativePiToPi(CMath.toRadians(spread ? centroid[0] : west + wide / 2)),
      lat: CMath.toRadians(CMath.clamp(spread ? centroid[1] : middle, -80, 80)),
      height: this.heightFor((spread ? 70 : wide) * Math.cos(CMath.toRadians(middle)), Math.min(60, north - south)),
    };
  }

  /** Frames a country by its size, so Russia and Monaco both fill the view. */
  flyTo(bbox: [number, number, number, number], centroid: [number, number]): void {
    this.leaveHome();
    this.framed = { bbox, centroid };
    this.rig.fly(this.viewOf(this.framed));
  }

  /** Moves to a point, coming no closer than a regional view. */
  lookAt([lon, lat]: [number, number]): void {
    this.leaveHome();
    this.rig.fly({ lon: CMath.toRadians(lon), lat: CMath.toRadians(lat), height: Math.min(this.rig.view.height, 5_500_000) });
  }

  zoom(direction: 1 | -1, small = false): void {
    this.rig.zoomBy((small ? 0.9 : 0.56) ** direction);
  }

  /** Zooms for as long as a button is held; 0 lets go. */
  holdZoom(direction: 1 | -1 | 0): void {
    this.rig.hold(direction * -1.5);
  }

  pan(right: number, up: number): void {
    this.rig.panBy(right, up);
  }

  private leaveHome(): void {
    this.framed = null;
    this.rig.idle(false);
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
    const id: unknown = (this.widget.scene.pick(at, reach, reach) as { id?: unknown } | undefined)?.id;
    // Fill instances carry a plain "UA:3"; everything else an object.
    if (typeof id === 'string') return { iso2: id.slice(0, 2) };
    return id && typeof id === 'object' && ('iso2' in id || 'quake' in id) ? (id as PickId) : null;
  }

  private tap(x: number, y: number): void {
    // A fingertip covers more than a cursor does.
    const hit = this.pick(new Cartesian2(x, y), this.opts.lowDetail ? 17 : 7);
    if (hit && 'quake' in hit) this.opts.onPickQuake(hit.quake);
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
    const iso2 = hit && 'iso2' in hit ? hit.iso2 : null;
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

/** What a map has room for. The lists and the country's own page use the full name. */
const pinCache = new Map<string, HTMLCanvasElement>();
/** A dot with light around it, and a little shadow so it reads over desert and ice. */
function pinImage(colour: Color): HTMLCanvasElement {
  const css = colour.toCssHexString();
  const cached = pinCache.get(css);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 144;
  const ctx = canvas.getContext('2d')!;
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
  ctx.fillStyle = css;
  ctx.beginPath();
  ctx.arc(72, 72, 23, 0, Math.PI * 2);
  ctx.fill();
  pinCache.set(css, canvas);
  return canvas;
}

/** Side of a quake's ring in CSS pixels. Each whole magnitude is a clear step up. */
const ringSize = (magnitude: number): number => CMath.clamp(12 + (magnitude - 4.5) * 11, 12, 60);

const ringCache = new Map<boolean, HTMLCanvasElement>();
function ringImage(double: boolean): HTMLCanvasElement {
  const cached = ringCache.get(double);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  for (const [radius, width] of double ? [[56, 8], [32, 7]] : [[54, 11]]) {
    ctx.beginPath();
    ctx.arc(64, 64, radius!, 0, Math.PI * 2);
    ctx.lineWidth = width! + 6;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.stroke();
    ctx.lineWidth = width!;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
  ringCache.set(double, canvas);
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

