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
  EasingFunction,
  EllipsoidTerrainProvider,
  GeometryInstance,
  HorizontalOrigin,
  ImageryLayer,
  Ion,
  LabelCollection,
  LabelStyle,
  Material,
  Math as CMath,
  NearFarScalar,
  PerInstanceColorAppearance,
  PointPrimitiveCollection,
  PolygonGeometry,
  PolygonHierarchy,
  PolylineCollection,
  PolylineColorAppearance,
  PolylineGeometry,
  Primitive,
  Rectangle,
  SceneMode,
  SceneTransforms,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  SingleTileImageryProvider,
  TileMapServiceImageryProvider,
  VerticalOrigin,
  type ImageryProvider,
  type Label,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { Quake, StatusId } from '../../shared/live';
import { nightCanvas } from './night';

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

const NAME_FONT = '500 12px Archivo, sans-serif';
/** Pixels between a country's centre and its name. */
const NAME_DROP = 10;
const easeOut = EasingFunction.CUBIC_OUT;

/** What the pointer found. Attached to every pickable primitive as its id. */
type PickId = { iso2: string } | { quake: string };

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
  private readonly pins: PointPrimitiveCollection;
  private readonly rings: BillboardCollection;
  private readonly names: LabelCollection;
  /** Largest country first, which is the order names are given room in. */
  private nameInfo: Array<{ label: Label; position: Cartesian3; normal: Cartesian3; metres: number; width: number }> = [];
  private readonly namesFrom = new Cartesian3();
  private namesWidth = 0;
  private readonly lines: PolylineCollection;
  private night: ImageryLayer | null = null;
  private nightOn = true;
  private tileset: Cesium3DTileset | null = null;
  private spinning: boolean;
  /** Longitude the idle globe is turning towards, in radians still to go. */
  private turn = 0;
  private atHome = true;
  private imageryFailed = false;
  private lineRun = 0;

  constructor(private readonly opts: GlobeOptions) {
    this.reducedMotion = opts.reducedMotion;
    this.spinning = !opts.reducedMotion;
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
    // A thin, cool, quiet limb. The default blue glow is louder than the news.
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.brightnessShift = -0.22;
      scene.skyAtmosphere.saturationShift = -0.55;
    }
    if (scene.skyBox) scene.skyBox.show = false;
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    scene.globe.showGroundAtmosphere = false;
    scene.fog.enabled = false;
    scene.globe.enableLighting = false;
    scene.highDynamicRange = false;

    const controls = scene.screenSpaceCameraController;
    controls.minimumZoomDistance = 180_000;
    controls.enableTilt = false;
    controls.enableLook = false;

    this.lines = scene.primitives.add(new PolylineCollection());
    this.pins = scene.primitives.add(new PointPrimitiveCollection());
    this.rings = scene.primitives.add(new BillboardCollection({ scene }));
    this.names = scene.primitives.add(new LabelCollection({ scene }));

    void this.setImagery(opts.imagery);
    void this.refreshNight();
    window.setInterval(() => void this.refreshNight(), 5 * 60_000);
    this.installIdleSpin();
    this.installPicking();
    this.goHome(false);

    // Keep the whole globe in frame as the space for it changes, until the
    // reader has taken the camera somewhere themselves.
    new ResizeObserver(() => {
      this.widget.resize();
      if (this.atHome) this.goHome(false);
      this.render();
    }).observe(opts.container);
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

  /** Redraws the shadow where it is night. The line moves a degree every four minutes. */
  private async refreshNight(): Promise<void> {
    const layers = this.widget.imageryLayers;
    const provider = await SingleTileImageryProvider.fromUrl(nightCanvas(new Date()).toDataURL('image/png'));
    const next = layers.addImageryProvider(provider);
    next.show = this.nightOn;
    if (this.night) layers.remove(this.night);
    this.night = next;
    layers.raiseToTop(next);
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
        appearance: underlay(new PolylineColorAppearance({ translucent: false })),
        allowPicking: false,
      }),
      1,
    );
    this.addNames(countries);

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
      const look = `${status}${iso2 === this.hovered ? '+hover' : ''}`;
      if (this.painted.get(iso2) === look) continue;
      this.painted.set(iso2, look);

      const base = FILL[status];
      const fill = iso2 === this.hovered ? Color.lerp(base, PAPER, 0.35, new Color()).withAlpha(base.alpha + 0.14) : base;
      const write = (primitive: Primitive, ids: string[] | undefined, colour: Color) => {
        for (const id of ids ?? []) {
          const attributes = primitive.getGeometryInstanceAttributes(id) as { color: Uint8Array } | undefined;
          if (attributes) attributes.color = ColorGeometryInstanceAttribute.toValue(colour);
        }
      };
      write(this.fills, this.fillIds.get(iso2), fill);
      write(this.borders, this.borderIds.get(iso2), BORDER[status]);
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
          width: ctx.measureText(c.name).width,
          label: this.names.add({
            position,
            show: false,
            text: c.name,
            font: NAME_FONT,
            fillColor: PAPER.withAlpha(0.9),
            outlineColor: Color.BLACK.withAlpha(0.8),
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

    const fovy = (camera.frustum as { fovy?: number }).fovy ?? CMath.PI_OVER_THREE;
    const scale = canvas.clientHeight / (2 * Math.tan(fovy / 2));
    const toCamera = new Cartesian3();
    const taken: Array<[number, number, number]> = [];
    for (const { label, position, normal, metres, width } of this.nameInfo) {
      Cartesian3.subtract(at, position, toCamera);
      const distance = Cartesian3.magnitude(toCamera);
      const facing = Cartesian3.dot(toCamera, normal) / distance;
      // A name already up is kept a little longer, so it does not flicker.
      const room = (metres * scale) / distance > width * (label.show ? 0.78 : 0.9);
      let show = room && facing > (label.show ? 0.36 : 0.42);
      if (show) {
        const p = SceneTransforms.worldToWindowCoordinates(scene, position);
        const half = width / 2 + 5;
        show = p !== undefined && !taken.some(([x, y, h]) => Math.abs(x - p.x) < h + half && Math.abs(y - p.y) < 17);
        if (show) taken.push([p!.x, p!.y, half]);
      }
      if (label.show !== show) label.show = show;
    }
  }

  select(iso2: string | null): void {
    if (this.selected === iso2) return;
    this.selected = iso2;
    const { primitives } = this.widget.scene;
    if (this.outline) primitives.remove(this.outline);
    this.outline = null;

    // Selection is a heavier paper-white border. Filling the country hid the
    // imagery and the status colour, which are what the reader came to see.
    const shape = iso2 ? this.shapes.get(iso2) : undefined;
    if (shape) {
      this.outline = primitives.add(
        new Primitive({
          geometryInstances: shape.polygons.flat().map(
            (ring) =>
              new GeometryInstance({
                geometry: new PolylineGeometry({
                  positions: ring,
                  width: 2.6,
                  arcType: ArcType.NONE,
                  vertexFormat: PolylineColorAppearance.VERTEX_FORMAT,
                }),
                attributes: { color: ColorGeometryInstanceAttribute.fromColor(PAPER) },
              }),
          ),
          appearance: new PolylineColorAppearance({ translucent: false }),
          allowPicking: false,
          asynchronous: false,
        }),
        2,
      );
    }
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
        pixelSize: 4 + 9 * Math.sqrt(pin.count / most),
        color: PIN[pin.status],
        outlineColor: Color.BLACK.withAlpha(0.7),
        outlineWidth: 1.5,
        scaleByDistance: new NearFarScalar(2e6, 1.25, 2.6e7, 0.8),
        id: { iso2: pin.iso2 } satisfies PickId,
      });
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
      this.nightOn = on;
      if (this.night) this.night.show = on;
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
    const arcs = targets.map((t) => ({
      arc: greatCircleArc(from, t.centroid),
      line: this.lines.add({
        positions: [],
        width: t.kind === 'adversary' ? 2 : 1,
        material: Material.fromType('Color', {
          color: t.kind === 'adversary' ? INK_RED : PAPER.withAlpha(0.42),
        }),
      }),
    }));

    const started = performance.now();
    const draw = () => {
      if (run !== this.lineRun || this.widget.isDestroyed()) return;
      let done = true;
      arcs.forEach(({ arc, line }, i) => {
        const t = this.reducedMotion ? 1 : CMath.clamp((performance.now() - started - i * 40) / 800, 0, 1);
        if (t < 1) done = false;
        line.positions = arc.slice(0, Math.max(2, Math.round(arc.length * easeOut(t))));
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
    const frustum = this.widget.camera.frustum as { fov?: number };
    const half = Math.tan((frustum.fov ?? CMath.PI_OVER_THREE) / 2) * (Math.min(w, h) / Math.max(w, h, 1) || 1);
    return EARTH_RADIUS / Math.sin(Math.atan(half * 0.87)) - EARTH_RADIUS;
  }

  goHome(animate = true): void {
    this.atHome = true;
    this.spinning = !this.reducedMotion;
    this.turn = 0;
    const height = this.homeHeight();
    this.widget.scene.screenSpaceCameraController.maximumZoomDistance = height * 1.5;
    const camera = this.widget.camera;
    if (!animate) {
      // Resizing must not throw away how far the globe has already turned.
      const here = camera.positionCartographic;
      const kept = here.height > 1_000_000 && here.height < 1e9 && this.fills;
      camera.setView({
        destination: kept
          ? Cartesian3.fromRadians(here.longitude, here.latitude, height)
          : Cartesian3.fromDegrees(HOME[0], HOME[1], height),
      });
      return;
    }
    const lon = CMath.toDegrees(camera.positionCartographic.longitude);
    this.fly(Cartesian3.fromDegrees(lon, HOME[1], height), 1.2);
  }

  /** Frames a country by its size, so Russia and Monaco both fill the view. */
  flyTo(bbox: [number, number, number, number], centroid: [number, number]): void {
    this.leaveHome();
    const [west, south, east, north] = bbox;
    const width = (east - west + 360) % 360;
    const padLon = Math.max(1.6, width * 0.45);
    const padLat = Math.max(1.6, (north - south) * 0.45);

    if (width + padLon * 2 > 110) {
      // Too wide to frame as a rectangle without looking from over the pole.
      this.fly(Cartesian3.fromDegrees(centroid[0], centroid[1], Math.min(this.homeHeight() * 0.8, 1.1e7)), 1.5);
      return;
    }
    const wrap = (lon: number) => CMath.negativePiToPi(CMath.toRadians(lon));
    this.fly(
      new Rectangle(
        wrap(west - padLon),
        CMath.toRadians(Math.max(-88, south - padLat)),
        wrap(east + padLon),
        CMath.toRadians(Math.min(88, north + padLat)),
      ),
      1.5,
    );
  }

  /** Moves to a point, coming no closer than a regional view. */
  lookAt([lon, lat]: [number, number]): void {
    this.leaveHome();
    const height = Math.min(this.widget.camera.positionCartographic.height, 5_500_000);
    this.fly(Cartesian3.fromDegrees(lon, lat, height), 1.3);
  }

  zoom(direction: 1 | -1): void {
    this.leaveHome();
    const at = this.widget.camera.positionCartographic;
    const height = CMath.clamp(at.height * (direction > 0 ? 0.55 : 1.8), 200_000, this.homeHeight() * 1.4);
    this.fly(Cartesian3.fromRadians(at.longitude, at.latitude, height), 0.45);
  }

  private fly(destination: Cartesian3 | Rectangle, duration: number): void {
    this.widget.camera.flyTo({
      destination,
      duration: this.reducedMotion ? 0 : duration,
      easingFunction: easeOut,
      complete: () => this.render(),
    });
    this.render();
  }

  private leaveHome(): void {
    this.atHome = false;
    this.spinning = false;
    this.turn = 0;
  }

  /**
   * Turns an idle globe to face somewhere news just arrived from. Once the
   * reader has taken hold of it, it stays where they put it.
   */
  turnTowards([lon]: [number, number]): void {
    if (!this.spinning) return;
    this.turn = CMath.negativePiToPi(CMath.toRadians(lon) - this.widget.camera.positionCartographic.longitude);
  }

  private installIdleSpin(): void {
    const { camera, clock, canvas } = this.widget;
    let last = performance.now();
    clock.onTick.addEventListener(() => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!this.spinning) return;
      // About one revolution every six minutes: present, not distracting.
      let step = dt * 0.0175;
      if (Math.abs(this.turn) > 0.01) {
        step = this.turn * Math.min(1, dt * 1.8);
        this.turn -= step;
      }
      camera.rotate(Cartesian3.UNIT_Z, -step);
    });
    for (const type of ['pointerdown', 'wheel', 'touchstart'] as const) {
      canvas.addEventListener(type, () => this.leaveHome(), { passive: true });
    }
  }

  // -------------------------------------------------------------------------
  // Pointer
  // -------------------------------------------------------------------------

  private pick(at: Cartesian2): PickId | null {
    const id: unknown = (this.widget.scene.pick(at, 7, 7) as { id?: unknown } | undefined)?.id;
    // Fill instances carry a plain "UA:3"; everything else an object.
    if (typeof id === 'string') return { iso2: id.slice(0, 2) };
    return id && typeof id === 'object' && ('iso2' in id || 'quake' in id) ? (id as PickId) : null;
  }

  private installPicking(): void {
    const { canvas } = this.widget;
    const handler = new ScreenSpaceEventHandler(canvas);
    handler.setInputAction((e: { position: Cartesian2 }) => {
      const hit = this.pick(e.position);
      if (hit && 'quake' in hit) this.opts.onPickQuake(hit.quake);
      else this.opts.onPickCountry(hit?.iso2 ?? null);
    }, ScreenSpaceEventType.LEFT_CLICK);

    // At most one pick per frame: each is a render of its own.
    let pending: Cartesian2 | null = null;
    const hover = () => {
      const at = pending;
      pending = null;
      if (!at || this.widget.isDestroyed()) return;
      const hit = this.pick(at);
      const iso2 = hit && 'iso2' in hit ? hit.iso2 : null;
      canvas.style.cursor = hit ? 'pointer' : 'grab';
      if (this.hovered !== iso2) {
        this.hovered = iso2;
        this.repaint();
      }
      this.opts.onHover(hit ? { ...hit, x: at.x, y: at.y } : null);
    };
    handler.setInputAction((e: { endPosition: Cartesian2 }) => {
      if (!pending) requestAnimationFrame(hover);
      pending = Cartesian2.clone(e.endPosition);
    }, ScreenSpaceEventType.MOUSE_MOVE);
    canvas.addEventListener('pointerleave', () => {
      pending = null;
      this.hovered = null;
      this.repaint();
      this.opts.onHover(null);
    });
  }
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

