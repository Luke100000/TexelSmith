import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';

const bundleUrl = new URL('../dist/texel_smith.js', import.meta.url);
const bundle = await readFile(bundleUrl, 'utf8');

let registration;
let action;
const actions = [];
let deleted = false;
const menuActions = [];
let quickMessage;
let colorPanelColor = '#33aa55';
let colorPanelSet;
let copiedText;
let openedMaterialLibraryPath;
let openedMaterialLibraryWithSystem;
let electronShellAvailable = true;
const materialPanels = [];
const panelsById = {};
let textureEditOptions;
let textureUpdated = false;
let undoInitAspects;
let undoFinishAction;
let undoRotationSnapshot;
let undoCanceled = false;
let activeDialog;
let registeredCubeProperty;
let registeredGroupProperty;
let importFilesCallback;
let readFilesCallback;
let projectCompileListener;
let projectMergeCalls = 0;
let nextUuid = 1;
let bbmodelSourceAvailable = true;
const blockbenchListeners = new Map();
const putImages = [];
const modes = {
  options: {
    edit: { id: 'edit' },
    paint: { id: 'paint' },
    pose: { id: 'pose' },
  },
};
const outlinerModes = ['edit', 'paint'];
panelsById.outliner = { condition: { modes: outlinerModes } };
panelsById.textures = { condition: { modes: ['edit', 'paint'] } };
class MockMode {
  constructor(id, options) {
    this.id = id;
    this.options = options;
    modes.options[id] = this;
  }
  delete() {
    delete modes.options[this.id];
  }
}


class MockAction {
  constructor(id, options) {
    this.id = id;
    this.options = options;
    actions.push(this);
    action = this;
  }

  delete() {
    deleted = true;
  }
}

class MockTool {
  delete() {}
}

class MockKeybind {
  constructor(keys) {
    this.keys = keys;
  }
}

class MockDialog {
  constructor(options) {
    this.options = options;
    this.values = Object.fromEntries(
      Object.entries(options.form).map(([key, value]) => [key, value.value]),
    );
  }

  show() {
    activeDialog = this;
    return this;
  }

  change(values) {
    this.values = {...this.values, ...values};
    this.options.onFormChange(this.values);
  }

  confirm() {
    this.options.onConfirm?.(this.values);
    this.options.onClose?.(0);
  }

  cancel() {
    this.options.onCancel?.();
    this.options.onClose?.(1);
  }

  getFormResult() {
    return this.values;
  }
}

class MockPanel {
  constructor(id, options) {
    this.id = id;
    this.options = options;
    this.visible = false;
    this.handle = {
      listeners: new Map(),
      addEventListener(event, listener) {
        this.listeners.set(event, listener);
      },
      removeEventListener(event, listener) {
        if (this.listeners.get(event) === listener) this.listeners.delete(event);
      },
    };
    materialPanels.push(this);
    panelsById[id] = this;
  }

  delete() {}

  isVisible() {
    return this.visible;
  }
}

class MockProperty {
  constructor(target, type, name, options) {
    this.target = target;
    this.type = type;
    this.name = name;
    this.options = options;
    registeredCubeProperty = this;
    target.properties ??= {};
    target.properties[name] = this;
    if (target === MockGroup) registeredGroupProperty = this;
  }

  delete() {
    delete this.target.properties[this.name];
  }
}

const outlinerRoot = [];

class MockOutlinerNode {
  addTo(parent = 'root') {
    this.removeFromParent();
    this.parent = parent;
    (parent === 'root' ? outlinerRoot : parent.children).push(this);
    return this;
  }

  removeFromParent() {
    const siblings = this.parent === 'root' ? outlinerRoot : this.parent?.children;
    const index = siblings?.indexOf(this) ?? -1;
    if (index >= 0) siblings.splice(index, 1);
    return this;
  }

  getAllAncestors() {
    const ancestors = [];
    let parent = this.parent;
    while (parent && parent !== 'root') {
      ancestors.push(parent);
      parent = parent.parent;
    }
    return ancestors;
  }

  remove(removeChildren) {
    if (removeChildren && this.children) [...this.children].forEach((child) => child.remove(true));
    this.removeFromParent();
    return this;
  }
}

class MockGroup extends MockOutlinerNode {
  static all = [];
  static first_selected;
  static selected = [];
  static properties = {};

  constructor(data = {}) {
    super();
    Object.assign(this, data);
    this.name ??= 'group';
    this.uuid ??= `group-${nextUuid++}`;
    this.children = [];
    this.parent = 'root';
  }

  init() {
    MockGroup.all.push(this);
    return this;
  }

  forEachChild(callback) {
    this.children.forEach((child) => {
      callback(child);
      if (child instanceof MockGroup) child.forEachChild(callback);
    });
  }

  remove(removeChildren) {
    super.remove(removeChildren);
    const index = MockGroup.all.indexOf(this);
    if (index >= 0) MockGroup.all.splice(index, 1);
    return this;
  }
}

class MockOutlinerElement extends MockOutlinerNode {
  static all = [];

  constructor(data = {}) {
    super();
    Object.assign(this, data);
    this.uuid ??= `element-${nextUuid++}`;
    this.faces = structuredClone(data.faces ?? {});
    this.parent = 'root';
  }

  init() {
    MockOutlinerElement.all.push(this);
    return this;
  }

  remove() {
    super.remove();
    const index = MockOutlinerElement.all.indexOf(this);
    if (index >= 0) MockOutlinerElement.all.splice(index, 1);
    return this;
  }

  static isTypePermitted(type) {
    return type === 'cube';
  }

  static fromSave(data) {
    return new MockOutlinerElement(data);
  }
}

class MockTexture {
  static all = [];

  constructor(data = {}, uuid) {
    Object.assign(this, data);
    this.uuid = uuid;
    this.source ??= '';
    this.saved = true;
    this.internal ??= false;
    this.stopWatcherCalls = 0;
    this.canvas = {toDataURL: () => 'data:image/png;base64,Y2FjaGVk'};
  }

  add() {
    MockTexture.all.push(this);
    return this;
  }

  extend(data) {
    Object.assign(this, data);
    return this;
  }

  fromDataURL(source) {
    this.source = source;
    this.saved = false;
    return this;
  }

  loadContentFromPath(sourcePath) {
    this.path = sourcePath;
    this.source = sourcePath;
    this.saved = true;
    return this;
  }

  loadEmpty() {
    this.source = 'data:image/png;base64,bWlzc2luZw==';
    return this;
  }

  stopWatcher() {
    this.stopWatcherCalls += 1;
  }

  remove() {
    const index = MockTexture.all.indexOf(this);
    if (index >= 0) MockTexture.all.splice(index, 1);
  }
}

const textureContext = {
  imageSmoothingEnabled: true,
  clearRect() {},
  createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  },
  getImageData(x, y, width, height) {
    return { data: new Uint8ClampedArray(width * height * 4) };
  },
  putImageData(imageData, x, y) {
    putImages.push({ imageData, x, y });
  },
};
const originalLayerWrites = [];
const originalLayerClears = [];
let aoLayerClears = 0;
let aoLayerWrites = 0;
const originalLayerContext = {
  imageSmoothingEnabled: true,
  clearRect(x, y, width, height) {
    originalLayerClears.push({ x, y, width, height });
  },
  createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  },
  getImageData(x, y, width, height) {
    return { data: new Uint8ClampedArray(width * height * 4) };
  },
  putImageData(imageData, x, y) {
    originalLayerWrites.push({ imageData, x, y });
  },
};
const aoLayerKept = [];
const aoLayerContext = {
  clearRect() {
    aoLayerClears += 1;
  },
  getImageData(x, y, width, height) {
    return { kept: true, x, y, width, height };
  },
  createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  },
  putImageData(imageData) {
    if (imageData.kept) aoLayerKept.push(imageData);
    aoLayerWrites += 1;
  },
};

class MockTextureLayer {
  constructor(data, texture) {
    this.name = data?.name ?? 'layer';
    this.texture = texture;
    this.offset = [0, 0];
    this.canvas = {
      width: 0,
      height: 0,
      getContext() {
        return this.context;
      },
    };
    this.canvas.context = this.name === 'generated'
      ? textureContext
      : this.name === 'AO'
        ? aoLayerContext
        : originalLayerContext;
    this.ctx = this.canvas.context;
  }

  setSize(width, height) {
    this.canvas.width = width;
    this.canvas.height = height;
  }

  select() {
    this.texture.selected_layer = this;
  }
}

const assignedTexture = {
  canvas: { width: 16, height: 16 },
  width: 16,
  height: 16,
  layers: [],
  layers_enabled: false,
  selected_layer: null,
  activateLayers() {
    this.layers_enabled = true;
    const original = new MockTextureLayer({}, this);
    original.setSize(this.width, this.height);
    this.layers.push(original);
    original.select();
  },
  edit(callback, options) {
    textureEditOptions = options;
    const activeLayer = this.selected_layer ?? this.layers[0];
    callback(activeLayer?.canvas ?? {
      getContext() {
        return textureContext;
      },
    });
  },
  updateChangesAfterEdit() {
    textureUpdated = true;
  },
};

const atlasPixels = new Uint8ClampedArray(8 * 4 * 4).fill(17);
const atlasContext = {
  imageSmoothingEnabled: true,
  clearRect() {},
  getImageData(x, y, width, height) {
    return { data: atlasPixels.slice(0, width * height * 4) };
  },
  createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  },
  putImageData(imageData, x, y) {
    for (let row = 0; row < imageData.data.length / 4 / imageData.width; row++) {
      for (let column = 0; column < imageData.width; column++) {
        const sourceIndex = (row * imageData.width + column) * 4;
        const targetIndex = ((y + row) * 8 + x + column) * 4;
        atlasPixels.set(imageData.data.slice(sourceIndex, sourceIndex + 4), targetIndex);
      }
    }
  },
};

const atlasTexture = {
  name: 'small.png',
  canvas: {
    width: 8,
    height: 4,
    getContext() {
      return atlasContext;
    },
  },
  edit(callback) {
    callback({
      getContext() {
        return atlasContext;
      },
    });
  },
  updateChangesAfterEdit() {},
};

const sourcePixels = new Uint8ClampedArray([
  1, 2, 3, 255,
  4, 5, 6, 255,
  7, 8, 9, 255,
  10, 11, 12, 255,
]);
const topMaterialPixels = new Uint8ClampedArray(16).fill(0);
for (let pixel = 0; pixel < 4; pixel++) {
  topMaterialPixels[pixel * 4] = 200;
  topMaterialPixels[pixel * 4 + 3] = 255;
}

class MockImage {
  constructor() {
    this.width = 2;
    this.height = 2;
    this.naturalWidth = 2;
    this.naturalHeight = 2;
  }

  set src(value) {
    this.source = value;
    this.onload?.();
  }
}

const context = {
  Math: Object.assign(Object.create(Math), {random: () => 0.99}),
  Image: MockImage,
  Uint8ClampedArray,
  btoa(value) {
    return Buffer.from(value, 'binary').toString('base64');
  },
  document: {
    createElement() {
      let drawnImage;
      const element = {
        width: 0,
        height: 0,
        className: '',
        title: '',
        style: {},
        children: [],
        listeners: {},
        addEventListener(type, callback) {
          this.listeners[type] = callback;
        },
        replaceChildren(...children) {
          this.children = children;
        },
        querySelectorAll() {
          return { forEach() {} };
        },
        getContext() {
          return {
            imageSmoothingEnabled: true,
            drawImage(image) {
              drawnImage = image;
            },
            getImageData() {
              return {
                data: drawnImage?.source.endsWith('iVBORwE=')
                  ? topMaterialPixels
                  : sourcePixels,
              };
            },
          };
        },
      };
      return element;
    },
  },
  ColorPanel: {
    get() {
      return colorPanelColor;
    },
    set(color) {
      colorPanelSet = color;
    },
  },
  navigator: {
    clipboard: {
      async writeText(text) {
        copiedText = text;
      },
    },
  },
  setTimeout,
  clearTimeout,
  requireNativeModule(module) {
    if (module === 'fs') {
      return {
        readdirSync(root) {
          if (root.endsWith('/plugins/materials')) return ['wood.png', 'nested'];
          if (root.endsWith('/plugins/materials/nested')) {
            return ['zinc_side.png', 'zinc_top.png', 'zinc_north.png'];
          }
          return ['stone.png'];
        },
        statSync(path) {
          return {
            isFile() {
              return path.endsWith('.js') || path.endsWith('.png') ||
                (bbmodelSourceAvailable && path.endsWith('.bbmodel'));
            },
            isDirectory() {
              return path.endsWith('/plugins/materials/nested');
            },
          };
        },
        readFileSync(path) {
          return new Uint8Array(
            path.endsWith('zinc_top.png') ? [137, 80, 78, 71, 1] : [137, 80, 78, 71],
          );
        },
        mkdirSync() {},
      };
    }
    if (module === 'path') {
      return {
        join: path.join,
        dirname: path.dirname,
        relative: path.relative,
        resolve: path.resolve,
      };
    }
    if (module === 'electron') {
      return {
        app: {
          getPath(name) {
            assert.equal(name, 'userData');
            return '/blockbench-user-data';
          },
        },
        shell: electronShellAvailable
          ? {
              openPath(path) {
                openedMaterialLibraryPath = path;
                return Promise.resolve('');
              },
            }
          : undefined,
      };
    }
    if (module === 'child_process') {
      return {
        execFile(command, args, callback) {
          openedMaterialLibraryWithSystem = { command, path: args[0] };
          callback();
        },
      };
    }
  },
  Action: MockAction,
  Panel: MockPanel,
  Property: MockProperty,
  Modes: modes,
  Mode: MockMode,
  Tool: MockTool,
  ModelProject: { all: [] },
  Vue: {
    observable(value) {
      return value;
    },
    delete(target, key) {
      delete target[key];
    },
    set(target, key, value) {
      target[key] = value;
    },
  },
  Blockbench: {
    showQuickMessage(message) {
      quickMessage = message;
    },
    on(event, callback) {
      blockbenchListeners.set(event, callback);
      return {
        delete() {
          blockbenchListeners.delete(event);
        },
      };
    },
    addCSS() {
      return { delete() {} };
    },
    import(options, callback) {
      importFilesCallback = callback;
    },
    read(paths, options, callback) {
      readFilesCallback = callback;
      return paths.map((filePath) => ({name: path.basename(filePath), path: filePath}));
    },
  },
  isApp: true,
  Project: {
    format: {id: 'free'},
    save_path: '/workspace/models/host.bbmodel',
    selected_texture: null,
  },
  Format: {id: 'free', edit_mode: true},
  Group: MockGroup,
  OutlinerElement: MockOutlinerElement,
  Outliner: {root: outlinerRoot, elements: MockOutlinerElement.all, selected: []},
  Texture: MockTexture,
  Canvas: {
    updateAllBones() {},
    updateAllPositions() {},
    updateAllFaces() {},
    updateAllUVs() {},
    updateView() {},
  },
  Codecs: {
    project: {
      merge(model, modelPath) {
        projectMergeCalls++;
        context.Undo.initEdit({
          elements: [],
          groups: [],
          textures: [],
          outliner: true,
        });
        const textures = model.textures.map((template) => {
          const existing = MockTexture.all.find((texture) => texture.path === template.path);
          if (existing) return existing;
          const texture = new MockTexture(template, template.uuid).add();
          if (template.relative_path) {
            texture.loadContentFromPath(path.resolve(path.dirname(modelPath), template.relative_path));
          } else if (template.source?.startsWith('data:')) {
            texture.fromDataURL(template.source);
          }
          return texture;
        });
        const nodes = new Map();
        model.elements.forEach((template) => {
          const element = MockOutlinerElement.fromSave(template).init();
          Object.keys(element.faces).forEach((face) => {
            const textureIndex = template.faces?.[face]?.texture;
            if (typeof textureIndex === 'number') element.faces[face].texture = textures[textureIndex]?.uuid;
          });
          nodes.set(template.uuid, element);
        });
        model.groups.forEach((template) => nodes.set(template.uuid, new MockGroup(template).init()));
        const attach = (entries, parent = 'root') =>
          entries.forEach((entry) => {
            const node = nodes.get(typeof entry === 'string' ? entry : entry.uuid);
            if (!node) return;
            node.addTo(parent);
            if (entry.children) attach(entry.children, node);
          });
        attach(model.outliner);
        context.Undo.finishEdit('Merge project');
      },
      on(event, callback) {
        if (event === 'compile') projectCompileListener = callback;
      },
      removeListener(event, callback) {
        if (event === 'compile' && projectCompileListener === callback) projectCompileListener = undefined;
      },
    },
  },
  guid() {
    return `generated-${nextUuid++}`;
  },
  pathToName(filePath, extension) {
    const name = path.basename(filePath);
    return extension ? name : name.replace(/\.[^.]+$/, '');
  },
  autoParseJSON(content) {
    return JSON.parse(content);
  },
  LZUTF8: {
    decompress(content) {
      return content;
    },
  },
  Panels: panelsById,
  Cube: { selected: [], all: [], properties: {} },
  Undo: {
    initEdit(aspects) {
      undoInitAspects = aspects;
      undoRotationSnapshot = new Map(
        [...(aspects.elements ?? []), ...(aspects.groups ?? [])]
          .filter((node) => Array.isArray(node.rotation))
          .map((node) => [node, [...node.rotation]]),
      );
    },
    finishEdit(action) {
      undoFinishAction = action;
      undoRotationSnapshot = undefined;
    },
    cancelEdit(revert) {
      undoCanceled = true;
      if (revert) undoRotationSnapshot?.forEach((rotation, node) => {
        node.rotation.splice(0, 3, ...rotation);
      });
      undoRotationSnapshot = undefined;
    },
  },
  MenuBar: {
    menus: {
      tools: {
        addAction(value) {
          menuActions.push(value);
        },
      },
    },
  },
  Keybind: MockKeybind,
  Dialog: MockDialog,
  BBPlugin: {
    register(id, options) {
      registration = { id, options };
    },
  },
  Plugins: {
    registered: {
      texel_smith: { path: '/plugins/texel_smith.js' },
    },
  },
  process: {
    env: {
      XDG_DATA_HOME: '/xdg-data',
    },
  },
};

vm.runInNewContext(bundle, context);
context.TextureLayer = MockTextureLayer;

assert.equal(registration?.id, 'texel_smith');
assert.equal(registration?.options.title, 'TexelSmith');
assert.equal(registration?.options.variant, 'both');
assert.equal(bundle.includes('new WebSocket'), false);

registration.options.onload();
const textureizeAction = actions.find(({ id }) => id === 'texelsmith_textureize_selected');
assert.ok(textureizeAction);
assert.ok(menuActions.includes(textureizeAction));
const autoPackAction = actions.find(({ id }) => id === 'texelsmith_auto_pack_uvs');
assert.equal(autoPackAction?.options.keybind.keys.key, 'u');
assert.equal(autoPackAction?.options.keybind.keys.ctrl, true);
assert.equal(autoPackAction?.options.keybind.keys.alt, true);
assert.ok(menuActions.includes(autoPackAction));
const pruneTextureAction = actions.find(({ id }) => id === 'texelsmith_prune_texture');
assert.equal(pruneTextureAction?.options.keybind.keys.key, 'p');
assert.equal(pruneTextureAction?.options.keybind.keys.ctrl, true);
assert.equal(pruneTextureAction?.options.keybind.keys.alt, true);
const randomizeRotationAction = actions.find(({ id }) => id === 'texelsmith_randomize_rotation');
assert.equal(randomizeRotationAction?.options.name, 'Randomize Rotation');
assert.equal(randomizeRotationAction?.options.keybind, undefined);
assert.equal(randomizeRotationAction?.options.condition(), false);
const rotatedElement = new MockOutlinerElement({rotation: [1, 2, 3]});
const rotatedGroup = new MockGroup({rotation: [-1, 0, 7]});
const rotatedChild = new MockOutlinerElement({rotation: [4, 5, 6]}).addTo(rotatedGroup);
context.Outliner.selected.push(rotatedElement, rotatedChild);
MockGroup.selected.push(rotatedGroup);
const rotatedNodes = [rotatedElement, rotatedGroup, rotatedChild];
const rotationsBefore = rotatedNodes.map((node) => [...node.rotation]);
randomizeRotationAction.options.click();
assert.equal(activeDialog.options.buttons[0], 'Apply');
assert.equal(activeDialog.options.buttons[1], 'Close');
assert.equal(activeDialog.options.form.range.type, 'range');
assert.equal(activeDialog.options.form.step.type, 'range');
assert.equal(activeDialog.options.form.traverse.label, 'Traverse to children');
assert.deepEqual(rotatedElement.rotation, [14.5, 15.5, 16.5]);
assert.deepEqual(rotatedGroup.rotation, [12.5, 13.5, 20.5]);
assert.deepEqual(rotatedChild.rotation, rotationsBefore[2]);
assert.equal(undoInitAspects.elements.length, 2);
assert.equal(undoInitAspects.elements[0], rotatedElement);
assert.equal(undoInitAspects.groups.length, 1);
assert.equal(undoInitAspects.groups[0], rotatedGroup);
activeDialog.change({range: 9, step: 2.25, traverse: true});
rotatedNodes.forEach((node, index) => assert.deepEqual(node.rotation, rotationsBefore[index].map((value) => value + 9)));
activeDialog.cancel();
rotatedNodes.forEach((node, index) => assert.deepEqual(node.rotation, rotationsBefore[index]));
assert.equal(undoCanceled, true);

undoCanceled = false;
randomizeRotationAction.options.click();
activeDialog.change({range: 9, step: 2.25, traverse: true});
activeDialog.confirm();
rotatedNodes.forEach((node, index) => assert.deepEqual(node.rotation, rotationsBefore[index].map((value) => value + 9)));
assert.equal(undoFinishAction, 'Randomize rotation');
assert.equal(undoCanceled, false);
context.Outliner.selected.length = 0;
MockGroup.selected.length = 0;
assert.equal(textureizeAction.options.condition(), false);
assert.deepEqual(
  Object.keys(modes.options),
  ['edit', 'texelsmith_materialize', 'texelsmith_lighting', 'paint', 'pose'],
);
assert.ok(outlinerModes.includes('texelsmith_materialize'));
assert.ok(outlinerModes.includes('texelsmith_lighting'));
assert.ok(panelsById.textures.condition.modes.includes('texelsmith_materialize'));
assert.ok(panelsById.textures.condition.modes.includes('texelsmith_lighting'));
assert.equal(registeredCubeProperty.name, 'texelsmith_settings');
assert.equal(registeredCubeProperty.type, 'object');
assert.equal(registeredCubeProperty.options.default, null);

context.Cube.selected.push({}, {});
assert.equal(textureizeAction.options.condition(), true);
textureizeAction.options.click();
assert.equal(quickMessage, 'TexelSmith: 2 selected cubes');

context.Cube.selected.length = 0;
const colorRampAction = actions.find(({ id }) => id === 'texelsmith_color_ramp');
assert.equal(colorRampAction?.options.keybind.keys.key, 'h');
assert.equal(colorRampAction?.options.keybind.keys.ctrl, true);
assert.equal(colorRampAction?.options.keybind.keys.alt, true);
colorRampAction.options.click();
assert.equal(activeDialog.options.title, 'Color Ramp');
assert.equal(activeDialog.options.form.base.type, 'color');
assert.equal(activeDialog.options.form.base.value, '#33aa55');
assert.equal(activeDialog.options.form.count.value, 5);
assert.equal(activeDialog.options.form.temperature.value, 22);
assert.equal(activeDialog.options.form.contrast.value, 100);
assert.equal(activeDialog.options.buttons[0], 'Close');
const colorRampSwatches = activeDialog.options.lines[0];
assert.equal(colorRampSwatches.children.length, 5);
for (const swatch of colorRampSwatches.children) {
  assert.equal(swatch.style.width, '30px');
  assert.equal(swatch.style.height, '30px');
}
colorRampSwatches.children[2].listeners.click();
assert.equal(colorPanelSet, '#33aa55');
assert.equal(copiedText, '#33aa55');
colorRampSwatches.children[4].listeners.click();
assert.notEqual(colorPanelSet, '#33aa55');
assert.equal(copiedText, colorPanelSet);
assert.match(colorPanelSet, /^#[0-9a-f]{6}$/);
activeDialog.change({base: {toRgb: () => ({r: 220, g: 30, b: 30})}});
assert.equal(activeDialog.options.lines[0].children[2].style.background, '#dc1e1e');
assert.equal(activeDialog.options.lines[0].children[2].style.width, '30px');

context.Cube.selected.length = 0;
const materialSettingsPanel = materialPanels.find(
  (panel) => panel.id === 'texelsmith_material_settings',
);
assert.ok(materialSettingsPanel);
const materialLibraryPanel = materialPanels.find(
  (panel) => panel.id === 'texelsmith_material_library',
);
const globalSettingsPanel = materialPanels.find(
  (panel) => panel.id === 'texelsmith_global_settings',
);
const lightingPanel = panelsById.texelsmith_lighting;
const aoSettingsPanel = panelsById.texelsmith_ao_settings;
assert.ok(materialLibraryPanel);
assert.ok(globalSettingsPanel);
assert.deepEqual(Array.from(lightingPanel.options.condition.modes), ['texelsmith_lighting']);
assert.deepEqual(Array.from(aoSettingsPanel.options.condition.modes), ['texelsmith_lighting']);
assert.equal(materialSettingsPanel.options.component.template.includes('receive_ao'), false);
assert.equal(globalSettingsPanel.options.component.template.includes('AO'), false);
assert.ok(materialSettingsPanel.options.component.template.includes('@click="autoUV"'));
assert.ok(materialSettingsPanel.options.component.template.includes('@click="clearOverlay"'));
assert.ok(lightingPanel.options.component.template.includes("setCubeSetting('auto_uv'"));
assert.equal(materialSettingsPanel.options.name, 'Cube Settings');
assert.ok(materialSettingsPanel.options.component.template.includes('v-if="selectedSettings"'));
assert.ok(materialSettingsPanel.options.component.template.includes('@click="refreshSelectedCubes"'));
assert.equal(materialSettingsPanel.options.component.template.includes('Paint selected cubes'), false);
assert.equal(aoSettingsPanel.options.component.data().settings.strength, 1.25);
assert.ok(aoSettingsPanel.options.component.template.includes('max="2"'));
assert.deepEqual(Array.from(materialLibraryPanel.options.condition.modes), ['texelsmith_materialize']);
assert.ok(
  materialLibraryPanel.options.component.template.indexOf('terrain') <
    materialLibraryPanel.options.component.template.indexOf('refresh'),
);
assert.ok(materialLibraryPanel.options.component.template.includes('@keydown.stop'));
assert.ok(materialLibraryPanel.options.component.template.includes('@keypress.stop'));
assert.ok(materialLibraryPanel.options.component.template.includes('@keyup.stop'));
assert.deepEqual(Array.from(materialSettingsPanel.options.condition.modes), ['texelsmith_materialize']);
assert.equal(materialSettingsPanel.options.resizable, true);
assert.ok(materialSettingsPanel.options.component.template.includes('Copy material'));
assert.ok(materialSettingsPanel.options.component.template.includes('Paste material'));

const materialLibrary = materialLibraryPanel.options.component.data();
assert.deepEqual(
  Array.from(materialLibrary.state.materials, (material) => material.name),
  ['stone', 'wood', 'zinc'],
);
assert.equal(
  materialLibrary.state.materials.find((material) => material.name === 'wood').faces.north.path,
  '/plugins/materials/wood.png',
);
assert.equal(
  materialLibrary.state.materials.find((material) => material.name === 'zinc').faces.north.path,
  '/plugins/materials/nested/zinc_north.png',
);
assert.equal(
  materialLibrary.state.materials.find((material) => material.name === 'zinc').faces.up.path,
  '/plugins/materials/nested/zinc_top.png',
);
assert.equal(
  materialLibrary.state.materials.find((material) => material.name === 'zinc').faces.south.path,
  '/plugins/materials/nested/zinc_side.png',
);
assert.equal(
  materialLibrary.state.materials.find((material) => material.name === 'zinc').folderPath,
  'nested',
);
const materialLibraryComponent = materialLibraryPanel.options.component;
materialLibrary.isSearching = false;
assert.deepEqual(
  Array.from(materialLibraryComponent.computed.folders.call(materialLibrary), (folder) => folder.name),
  ['nested'],
);
assert.deepEqual(
  Array.from(materialLibraryComponent.computed.filteredMaterials.call(materialLibrary), (material) => material.name),
  ['stone', 'wood'],
);
materialLibraryPanel.options.component.methods.openFolder.call(materialLibrary, 'nested');
assert.deepEqual(
  Array.from(materialLibraryComponent.computed.filteredMaterials.call(materialLibrary), (material) => material.name),
  ['zinc'],
);
materialLibraryPanel.options.component.methods.openParentFolder.call(materialLibrary);
assert.equal(materialLibrary.currentFolder, '');
materialLibraryPanel.options.component.methods.reloadLibrary.call(materialLibrary);
assert.deepEqual(
  Array.from(materialLibrary.state.materials, (material) => material.name),
  ['stone', 'wood', 'zinc'],
);
materialLibraryPanel.options.component.methods.openLibrary.call(materialLibrary);
assert.equal(openedMaterialLibraryPath, '/xdg-data/TexelSmith/materials');
electronShellAvailable = false;
materialLibraryPanel.options.component.methods.openLibrary.call(materialLibrary);
assert.deepEqual(openedMaterialLibraryWithSystem, {
  command: 'xdg-open',
  path: '/xdg-data/TexelSmith/materials',
});
materialLibrary.$refs = { materialList: { clientWidth: 330 } };
materialLibraryPanel.options.component.methods.updateGrid.call(materialLibrary);
assert.equal(materialLibrary.columns, 4);
assert.equal(materialLibrary.tileSize, 78);

const paintedCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  faces: {
    north: {
      uv: [0, 0, 4, 4],
      getTexture() {
        return assignedTexture;
      },
    },
    south: {
      uv: [4, 0, 8, 4],
      getTexture() {
        return assignedTexture;
      },
    },
  },
};
context.Cube.selected.push(paintedCube);

const materialSettings = materialSettingsPanel.options.component.data();
materialSettings.state.selectionCount = 1;
const stoneMaterial = materialSettings.state.materials[0];
assert.equal(stoneMaterial.name, 'stone');
assert.deepEqual(Object.keys(stoneMaterial.faces).sort(), [
  'down',
  'east',
  'north',
  'south',
  'up',
  'west',
]);
assert.equal(
  stoneMaterial.faces.north.path,
  stoneMaterial.faces.down.path,
);
materialLibraryComponent.methods.selectMaterial.call(materialLibrary, stoneMaterial);
await new Promise((resolve) => setTimeout(resolve, 10));

assert.equal(textureUpdated, true);
assert.deepEqual(
  Array.from(assignedTexture.layers, (layer) => layer.name),
  ['generated', 'layer'],
);
assert.equal(assignedTexture.selected_layer.name, 'layer');
assert.equal(originalLayerWrites.length, 0);
assert.equal(aoLayerWrites, 0);
assert.equal(paintedCube.texelsmith_settings.material.material_id, stoneMaterial.id);
assert.equal(paintedCube.texelsmith_settings.material.axis, 'y');
assert.equal(paintedCube.texelsmith_settings.material.tiling_mode, 'smart');
assert.equal(paintedCube.texelsmith_settings.receive_ao, false);

const aoOnlyCube = {
  uuid: 'ao-only',
  from: [0, 0, 0],
  to: [2, 2, 2],
  origin: [0, 0, 0],
  faces: {
    north: { uv: [12, 12, 14, 14], getTexture: () => assignedTexture },
  },
};
context.Cube.all.splice(0, context.Cube.all.length, aoOnlyCube);
context.Cube.selected.splice(0, context.Cube.selected.length, aoOnlyCube);
const materialSettingsComponent = materialSettingsPanel.options.component;
const lightingComponent = lightingPanel.options.component;
const lighting = lightingComponent.data();
const aoOnlySettings = lightingComponent.computed.selectedSettings.call(lighting);
assert.equal(aoOnlySettings.material, null);
assert.equal(aoOnlySettings.cast_ao, true);
assert.equal(aoOnlySettings.receive_ao, false);
assert.equal(aoOnlySettings.auto_lighting, true);
materialSettingsComponent.methods.setCubeSetting.call(materialSettings, 'auto_refresh', false);
lightingComponent.methods.setCubeSetting.call(lighting, 'receive_ao', true);
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(aoOnlyCube.texelsmith_settings.auto_refresh, false);
assert.equal(aoOnlyCube.texelsmith_settings.receive_ao, true);
assert.equal(aoOnlyCube.texelsmith_settings.material, null);
const materialWritesBeforeAOOnlyRefresh = putImages.length;
const aoWritesBeforeAOOnlyRefresh = aoLayerWrites;
lightingComponent.methods.refresh.call(lighting);
assert.equal(putImages.length, materialWritesBeforeAOOnlyRefresh);
assert.ok(aoLayerWrites > aoWritesBeforeAOOnlyRefresh);
assert.equal(quickMessage, 'Refreshed ambient occlusion');

// Receivers without auto lighting keep their AO until refreshed while selected.
lightingComponent.methods.setCubeSetting.call(lighting, 'auto_lighting', false);
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(aoOnlyCube.texelsmith_settings.auto_lighting, false);
assert.deepEqual(aoLayerKept.map(({ x, y }) => [x, y]), [[12, 12]]);
context.Cube.selected.length = 0;
lightingComponent.methods.refresh.call(lighting);
assert.equal(aoLayerKept.length, 2);
context.Cube.selected.push(aoOnlyCube);
lightingComponent.methods.refresh.call(lighting);
assert.equal(aoLayerKept.length, 2);
lightingComponent.methods.setCubeSetting.call(lighting, 'auto_lighting', true);

// The shared Auto UV flag is the same value in both tabs.
lightingComponent.methods.setCubeSetting.call(lighting, 'auto_uv', false);
assert.equal(
  materialSettingsComponent.computed.selectedSettings.call(materialSettings).auto_uv,
  false,
);
lightingComponent.methods.setCubeSetting.call(lighting, 'cast_ao', false);
lightingComponent.methods.setCubeSetting.call(lighting, 'receive_ao', false);
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(aoOnlyCube.texelsmith_settings.auto_uv, false);
assert.equal(aoOnlyCube.texelsmith_settings.cast_ao, false);
assert.equal(aoOnlyCube.texelsmith_settings.receive_ao, false);
assert.equal(aoOnlyCube.texelsmith_settings.material, null);

context.Cube.all.length = 0;
context.Cube.selected.length = 0;
context.Cube.selected.push(paintedCube);
materialSettingsPanel.options.component.methods.setTilingMode.call(materialSettings, 'repeat');
assert.equal(paintedCube.texelsmith_settings.material.tiling_mode, 'repeat');
materialSettingsPanel.options.component.methods.setTilingMode.call(materialSettings, 'smart');
context.Cube.selected.length = 0;
await new Promise((resolve) => setTimeout(resolve, 10));
context.Cube.selected.push(paintedCube);
assert.equal(textureEditOptions.method, 'canvas');
assert.equal(textureEditOptions.no_undo, true);
assert.equal(textureEditOptions.no_update, true);
assert.equal(putImages.length, 2);
assert.deepEqual(Array.from(putImages[0].imageData.data.slice(0, 4)), [1, 2, 3, 255]);
assert.deepEqual(Array.from(putImages[0].imageData.data.slice(4, 8)), [4, 5, 6, 255]);
assert.deepEqual(Array.from(putImages[0].imageData.data.slice(8, 12)), [1, 2, 3, 255]);
assert.deepEqual(Array.from(putImages[0].imageData.data.slice(32, 36)), [1, 2, 3, 255]);
assert.equal(paintedCube.texelsmith_settings.material.bevel_strength, 0);
assert.equal(paintedCube.texelsmith_settings.material.bevel_size, 1);
assert.equal(paintedCube.texelsmith_settings.material.bevel_roundness, 1);
assert.equal(undoInitAspects.bitmap, true);
assert.equal(undoInitAspects.textures.length, 1);
assert.equal(undoFinishAction, 'Materialize stone');

materialSettingsPanel.options.component.methods.setNumberSetting.call(
  materialSettings,
  'brightness',
  1,
);
assert.equal(paintedCube.texelsmith_settings.material.brightness, 1);

const copiedMaterialCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  faces: paintedCube.faces,
  texelsmith_settings: {
    auto_uv: false,
    auto_refresh: false,
    cast_ao: false,
    receive_ao: false,
    material: null,
  },
};
context.Cube.selected.length = 0;
context.Cube.selected.push(paintedCube);
materialSettingsPanel.options.component.methods.copyMaterial.call(materialSettings);
assert.notEqual(materialSettings.copiedMaterial, paintedCube.texelsmith_settings.material);
assert.equal(materialSettings.copiedMaterial.brightness, 1);
materialSettings.copiedMaterial.brightness = -0.5;
assert.equal(paintedCube.texelsmith_settings.material.brightness, 1);
materialSettings.copiedMaterial.brightness = 1;
context.Cube.selected.length = 0;
context.Cube.selected.push(copiedMaterialCube);
const writesBeforePasting = putImages.length;
await materialSettingsPanel.options.component.methods.pasteMaterial.call(materialSettings);
assert.deepEqual(
  copiedMaterialCube.texelsmith_settings.material,
  paintedCube.texelsmith_settings.material,
);
assert.equal(copiedMaterialCube.texelsmith_settings.auto_uv, false);
assert.equal(copiedMaterialCube.texelsmith_settings.auto_refresh, false);
assert.equal(copiedMaterialCube.texelsmith_settings.cast_ao, false);
assert.equal(copiedMaterialCube.texelsmith_settings.receive_ao, false);
assert.equal(putImages.length, writesBeforePasting + 2);
assert.equal(quickMessage, 'Pasted stone material settings to 1 cube');
await new Promise((resolve) => setTimeout(resolve, 10));
putImages.length = writesBeforePasting;
context.Cube.selected.length = 0;
context.Cube.selected.push(paintedCube);
const aoWritesBeforeRepaint = aoLayerWrites;
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
assert.equal(putImages.length, 4);
assert.equal(aoLayerWrites, aoWritesBeforeRepaint);
assert.equal(quickMessage, 'Refreshed 1 materialized cube');
assert.deepEqual(Array.from(putImages[2].imageData.data.slice(0, 4)), [255, 255, 255, 255]);

sourcePixels.fill(128);
materialSettingsPanel.options.component.methods.setNumberSetting.call(
  materialSettings,
  'brightness',
  0,
);
materialSettingsPanel.options.component.methods.setNumberSetting.call(
  materialSettings,
  'bevel_strength',
  1,
);
materialSettingsPanel.options.component.methods.setNumberSetting.call(
  materialSettings,
  'bevel_size',
  1,
);
materialSettingsPanel.options.component.methods.setNumberSetting.call(
  materialSettings,
  'bevel_roundness',
  0,
);
assert.equal(paintedCube.texelsmith_settings.material.bevel_strength, 1);
assert.equal(paintedCube.texelsmith_settings.material.bevel_size, 1);
assert.equal(paintedCube.texelsmith_settings.material.bevel_roundness, 0);
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
assert.equal(putImages.length, 6);
const bevelPixels = putImages[4].imageData.data;
assert.ok(bevelPixels[4] > bevelPixels[16]);
assert.ok(bevelPixels[28] > bevelPixels[52]);
materialSettingsPanel.options.component.methods.setNumberSetting.call(
  materialSettings,
  'bevel_roundness',
  1,
);
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
assert.equal(putImages.length, 8);
assert.notEqual(putImages[6].imageData.data[0], 128);
assert.equal(putImages[6].imageData.data[40], 128);
materialSettingsPanel.options.component.methods.setNumberSetting.call(
  materialSettings,
  'bevel_roundness',
  -1,
);
assert.equal(paintedCube.texelsmith_settings.material.bevel_roundness, -1);
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
assert.equal(putImages.length, 10);

sourcePixels.fill(128);
const nonSquareCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  faces: {
    north: {
      uv: [0, 0, 8, 6],
      getTexture() {
        return assignedTexture;
      },
    },
  },
  texelsmith_settings: {
    material: {
      material_id: stoneMaterial.id,
      bevel_strength: 1,
      bevel_size: 2,
      bevel_roundness: 0,
    },
  },
};
context.Cube.selected.length = 0;
context.Cube.selected.push(nonSquareCube);
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
const nonSquarePixels = putImages.at(-1).imageData.data;
assert.notEqual(nonSquarePixels[(2 * 8 + 1) * 4], 128);
assert.equal(nonSquarePixels[(2 * 8 + 2) * 4], 128);
assert.notEqual(nonSquarePixels[(1 * 8 + 2) * 4], 128);
assert.equal(nonSquarePixels[(2 * 8 + 2) * 4], 128);

sourcePixels.fill(128);
nonSquareCube.texelsmith_settings.material.bevel_size = 4;
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
const connectedBevelPixels = putImages.at(-1).imageData.data;
assert.ok(
  Math.abs(
    connectedBevelPixels[(2 * 8 + 3) * 4] - connectedBevelPixels[(2 * 8 + 4) * 4],
  ) <= 64,
);

sourcePixels.set([
  1, 2, 3, 255,
  4, 5, 6, 255,
  7, 8, 9, 255,
  10, 11, 12, 255,
]);
const repeatCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  faces: {
    up: { uv: [0, 0, 4, 4], getTexture: () => assignedTexture },
    north: { uv: [4, 0, 8, 4], getTexture: () => assignedTexture },
    south: { uv: [8, 0, 12, 4], getTexture: () => assignedTexture },
    east: { uv: [0, 4, 4, 8], getTexture: () => assignedTexture },
    west: { uv: [4, 4, 8, 8], getTexture: () => assignedTexture },
    down: { uv: [8, 4, 12, 8], getTexture: () => assignedTexture },
  },
  texelsmith_settings: {
    material: {
      material_id: stoneMaterial.id,
      tiling_mode: 'repeat',
      axis: 'y',
    },
  },
};
context.Cube.selected.length = 0;
context.Cube.selected.push(repeatCube);
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
const repeatWrites = putImages.slice(-6);
const repeatTexel = (write, x, y) => Array.from(write.imageData.data.slice((y * 4 + x) * 4, (y * 4 + x + 1) * 4));
const [upWrite, northWrite, southWrite, eastWrite, westWrite, downWrite] = repeatWrites;
for (let pixel = 0; pixel < 4; pixel++) {
  assert.deepEqual(repeatTexel(upWrite, pixel, 0), repeatTexel(northWrite, 3 - pixel, 0));
  assert.deepEqual(repeatTexel(upWrite, pixel, 3), repeatTexel(southWrite, pixel, 0));
  assert.deepEqual(repeatTexel(upWrite, 3, pixel), repeatTexel(eastWrite, 3 - pixel, 0));
  assert.deepEqual(repeatTexel(upWrite, 0, pixel), repeatTexel(westWrite, pixel, 0));
  assert.deepEqual(repeatTexel(northWrite, pixel, 3), repeatTexel(downWrite, 3 - pixel, 3));
}
repeatCube.texelsmith_settings.material.axis = 'x';
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
const xAxisWrites = putImages.slice(-6);
for (let pixel = 0; pixel < 4; pixel++) {
  assert.deepEqual(repeatTexel(xAxisWrites[3], 3, pixel), repeatTexel(xAxisWrites[1], 0, pixel));
  assert.deepEqual(repeatTexel(xAxisWrites[3], 0, pixel), repeatTexel(xAxisWrites[2], 3, pixel));
  assert.deepEqual(repeatTexel(xAxisWrites[3], 3 - pixel, 0), repeatTexel(xAxisWrites[0], 3, pixel));
  assert.deepEqual(repeatTexel(xAxisWrites[3], pixel, 3), repeatTexel(xAxisWrites[5], 3, pixel));
  assert.deepEqual(repeatTexel(xAxisWrites[1], 3, pixel), repeatTexel(xAxisWrites[4], 0, pixel));
}
repeatCube.texelsmith_settings.material.axis = 'z';
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
const zAxisWrites = putImages.slice(-6);
for (let pixel = 0; pixel < 4; pixel++) {
  assert.deepEqual(repeatTexel(zAxisWrites[2], 3, pixel), repeatTexel(zAxisWrites[3], 0, pixel));
  assert.deepEqual(repeatTexel(zAxisWrites[2], 0, pixel), repeatTexel(zAxisWrites[4], 3, pixel));
  assert.deepEqual(repeatTexel(zAxisWrites[2], pixel, 0), repeatTexel(zAxisWrites[0], pixel, 3));
  assert.deepEqual(repeatTexel(zAxisWrites[2], pixel, 3), repeatTexel(zAxisWrites[5], pixel, 0));
  assert.deepEqual(repeatTexel(zAxisWrites[3], 3, pixel), repeatTexel(zAxisWrites[1], 0, pixel));
}

const zincMaterial = materialSettings.state.materials.find((material) => material.name === 'zinc');
assert.ok(zincMaterial);
const zTopMaterialCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  faces: {
    south: { uv: [0, 0, 4, 4], getTexture: () => assignedTexture },
  },
  texelsmith_settings: {
    material: {
      material_id: zincMaterial.id,
      tiling_mode: 'repeat',
      axis: 'z',
    },
  },
};
context.Cube.selected.length = 0;
context.Cube.selected.push(zTopMaterialCube);
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
assert.equal(putImages.at(-1).imageData.data[0], 200);

const smartGridCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  faces: {
    north: { uv: [0, 0, 12, 12], getTexture: () => assignedTexture },
  },
  texelsmith_settings: {
    material: {
      material_id: materialSettings.state.materials[0].id,
      tiling_mode: 'smart',
      axis: 'y',
    },
  },
};
context.Cube.selected.length = 0;
context.Cube.selected.push(smartGridCube);
await materialSettingsPanel.options.component.methods.refreshSelectedCubes.call(materialSettings);
const smartGridPixels = putImages.at(-1).imageData.data;
const smartTexel = (x, y) => smartGridPixels[(y * 12 + x) * 4];
assert.equal(smartTexel(0, 0), 1);
assert.equal(smartTexel(11, 0), 4);
assert.equal(smartTexel(0, 11), 7);
assert.equal(smartTexel(11, 11), 10);
assert.equal(smartTexel(3, 0), 4);
assert.equal(smartTexel(3, 1), 7);

const autoCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  origin: [0, 0, 0],
  preview_controller: {
    updateUV() {},
  },
  faces: {
    north: {
      uv: [0, 0, 2, 2],
      rotation: 0,
      getTexture() {
        return atlasTexture;
      },
    },
  },
  texelsmith_settings: {
    auto_uv: true,
    auto_refresh: false,
    material: { material_id: stoneMaterial.id },
  },
};
const fixedCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  origin: [0, 0, 0],
  faces: {
    north: {
      uv: [0, 0, 2, 2],
      rotation: 0,
      getTexture() {
        return atlasTexture;
      },
    },
  },
};
context.Cube.all.push(autoCube, fixedCube);
const finishEditListener = blockbenchListeners.get('finish_edit');
assert.ok(finishEditListener);
finishEditListener({ aspects: { elements: [autoCube] } });
await new Promise((resolve) => setTimeout(resolve, 10));
assert.deepEqual(Array.from(autoCube.faces.north.uv), [2, 0, 4, 2]);
assert.deepEqual(Array.from(fixedCube.faces.north.uv), [0, 0, 2, 2]);
finishEditListener({ aspects: { elements: [autoCube], uv_only: true } });
assert.equal(autoCube.texelsmith_settings.auto_uv, false);

autoCube.texelsmith_settings.auto_uv = true;
atlasTexture.canvas.width = 16;
atlasTexture.canvas.height = 16;
finishEditListener({ aspects: { elements: [autoCube], textures: [atlasTexture], uv_only: true } });
assert.equal(autoCube.texelsmith_settings.auto_uv, true);
autoCube.texelsmith_settings.auto_uv = false;
await new Promise((resolve) => setTimeout(resolve, 10));

const oversizedCube = {
  from: [0, 0, 0],
  to: [17, 17, 2],
  faces: {
    north: {
      uv: [0, 0, 1, 1],
      rotation: 0,
      getTexture() {
        return atlasTexture;
      },
    },
  },
  texelsmith_settings: {
    auto_uv: true,
    auto_refresh: false,
    material: { material_id: stoneMaterial.id },
  },
};
context.Cube.all.push(oversizedCube);
finishEditListener({ aspects: { elements: [oversizedCube] } });
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(
  quickMessage,
  'TexelSmith warning: 1 auto-UV face did not fit in small.png. Increase the texture resolution or free atlas space, then refresh Auto UV.',
);

const materializerDisabledCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  origin: [0, 0, 0],
  preview_controller: { updateUV() {} },
  faces: {
    north: { uv: [0, 0, 2, 2], rotation: 0, getTexture: () => assignedTexture },
  },
  texelsmith_settings: {
    auto_uv: true,
    auto_refresh: false,
    cast_ao: false,
    receive_ao: false,
    material: { material_id: materialSettings.state.materials[0].id },
  },
};
let untouchedTextureEdits = 0;
let untouchedTextureUpdates = 0;
const untouchedTexture = {
  name: 'untouched.png',
  width: 16,
  height: 16,
  canvas: {
    width: 16,
    height: 16,
    getContext: () => originalLayerContext,
  },
  layers: [],
  layers_enabled: true,
  selected_layer: null,
  edit() { untouchedTextureEdits += 1; },
  updateChangesAfterEdit() { untouchedTextureUpdates += 1; },
};
const untouchedArtistLayer = new MockTextureLayer({}, untouchedTexture);
untouchedArtistLayer.setSize(16, 16);
untouchedTexture.layers.push(untouchedArtistLayer);
untouchedTexture.selected_layer = untouchedArtistLayer;
const cubeWithoutMaterial = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  origin: [0, 0, 0],
  faces: {
    north: { uv: [0, 0, 2, 2], rotation: 0, getTexture: () => untouchedTexture },
  },
  texelsmith_settings: {
    receive_ao: true,
    material: null,
  },
};
context.Cube.all.splice(
  0,
  context.Cube.all.length,
  materializerDisabledCube,
  cubeWithoutMaterial,
);
const artistWritesBeforeAutoUV = originalLayerWrites.length;
const artistClearsBeforeAutoUV = originalLayerClears.length;
finishEditListener({ aspects: { elements: [materializerDisabledCube] } });
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(originalLayerWrites.length, artistWritesBeforeAutoUV);
assert.equal(originalLayerClears.length, artistClearsBeforeAutoUV);
assert.equal(untouchedTextureEdits, 0);
assert.ok(untouchedTextureUpdates > 0);
assert.deepEqual(
  Array.from(untouchedTexture.layers, (layer) => layer.name),
  ['layer', 'AO'],
);

const materializedSharedCube = {
  uuid: 'materialized-shared',
  from: [0, 0, 0],
  to: [2, 2, 2],
  origin: [0, 0, 0],
  preview_controller: { updateUV() {} },
  faces: {
    north: { uv: [8, 0, 10, 2], rotation: 0, getTexture: () => assignedTexture },
  },
  texelsmith_settings: {
    auto_uv: true,
    auto_refresh: true,
    cast_ao: false,
    receive_ao: false,
    material: { material_id: materialSettings.state.materials[0].id },
  },
};
const unmaterializedSharedCube = {
  uuid: 'unmaterialized-shared',
  from: [0, 0, 0],
  to: [2, 2, 2],
  origin: [0, 0, 0],
  faces: {
    north: { uv: [4, 0, 6, 2], rotation: 0, getTexture: () => assignedTexture },
  },
};
context.Cube.all.splice(
  0,
  context.Cube.all.length,
  materializedSharedCube,
  unmaterializedSharedCube,
);
const sharedArtistWritesBefore = originalLayerWrites.length;
const sharedArtistClearsBefore = originalLayerClears.length;
finishEditListener({ aspects: { elements: [materializedSharedCube] } });
await new Promise((resolve) => setTimeout(resolve, 10));
const sharedArtistWrites = originalLayerWrites.slice(sharedArtistWritesBefore);
const sharedArtistClears = originalLayerClears.slice(sharedArtistClearsBefore);
assert.ok(sharedArtistWrites.length > 0);
assert.equal(sharedArtistWrites.some(({ x, y }) => x === 4 && y === 0), false);
assert.equal(sharedArtistClears.some(({ x, y }) => x === 4 && y === 0), false);

const autoRefreshOnlyCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  faces: {
    north: { uv: [0, 0, 4, 4], getTexture: () => assignedTexture },
  },
  texelsmith_settings: {
    auto_uv: false,
    auto_refresh: true,
    material: {
      material_id: materialSettings.state.materials[0].id,
      tiling_mode: 'smart',
    },
  },
};
context.Cube.all.splice(0, context.Cube.all.length, autoRefreshOnlyCube);
context.Cube.selected.splice(0, context.Cube.selected.length, autoRefreshOnlyCube);
const writesBeforeTilingChange = putImages.length;
materialSettingsPanel.options.component.methods.setTilingMode.call(materialSettings, 'repeat');
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(autoRefreshOnlyCube.texelsmith_settings.material.tiling_mode, 'repeat');
assert.equal(putImages.length, writesBeforeTilingChange + 1);
assert.deepEqual(Array.from(autoRefreshOnlyCube.faces.north.uv), [0, 0, 4, 4]);
// Blockbench displays the internal bottom-to-top array in reverse order.
assert.deepEqual(
  Array.from(assignedTexture.layers, (layer) => layer.name),
  ['generated', 'layer', 'AO'],
);

for (let index = 0; index < sourcePixels.length; index += 4) {
  sourcePixels[index] = 128;
  sourcePixels[index + 1] = 128;
  sourcePixels[index + 2] = 128;
  sourcePixels[index + 3] = 255;
}
const writesBeforeTint = putImages.length;
materialSettingsPanel.options.component.methods.setNumberSetting.call(materialSettings, 'tint_hue', 0);
materialSettingsPanel.options.component.methods.setNumberSetting.call(materialSettings, 'tint_amount', 0.35);
await new Promise((resolve) => setTimeout(resolve, 10));
const tintedPixel = putImages.at(-1).imageData.data;
assert.equal(putImages.length, writesBeforeTint + 1);
assert.ok(tintedPixel[0] > tintedPixel[1]);
assert.ok(tintedPixel[0] > tintedPixel[2]);

assignedTexture.uuid = 'managed-texture';
MockTexture.all.push(assignedTexture);
const managedTextureRoot = new MockGroup({
  texelsmith_linked_model: {
    path: '/managed.bbmodel',
    texture_uuids: [assignedTexture.uuid],
  },
}).init();
const writesBeforeManagedRefresh = putImages.length;
materialSettingsPanel.options.component.methods.setNumberSetting.call(materialSettings, 'tint_amount', 0.4);
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(putImages.length, writesBeforeManagedRefresh);
const aoWritesBeforeManagedRefresh = aoLayerWrites;
autoRefreshOnlyCube.texelsmith_settings.receive_ao = true;
aoSettingsPanel.options.component.methods.setSetting.call(
  aoSettingsPanel.options.component.data(),
  'strength',
  '1.2',
);
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(aoLayerWrites, aoWritesBeforeManagedRefresh);
autoRefreshOnlyCube.texelsmith_settings.auto_uv = true;
const uvBeforeManagedRefresh = [...autoRefreshOnlyCube.faces.north.uv];
const writesBeforeManagedAutoUV = putImages.length;
finishEditListener({ aspects: { elements: [autoRefreshOnlyCube] } });
await new Promise((resolve) => setTimeout(resolve, 10));
assert.deepEqual(autoRefreshOnlyCube.faces.north.uv, uvBeforeManagedRefresh);
assert.equal(putImages.length, writesBeforeManagedAutoUV);
context.Project.selected_texture = assignedTexture;
pruneTextureAction.options.click();
assert.equal(quickMessage, 'Linked model textures are managed by sync and cannot be pruned');
context.Project.selected_texture = null;
managedTextureRoot.remove(true);
const writesBeforeManagedRelease = putImages.length;
materialSettingsPanel.options.component.methods.setNumberSetting.call(materialSettings, 'tint_amount', 0.45);
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(putImages.length, writesBeforeManagedRelease + 1);
MockTexture.all.splice(MockTexture.all.indexOf(assignedTexture), 1);
delete assignedTexture.uuid;

const importLinkedAction = actions.find(({ id }) => id === 'texelsmith_import_linked_model');
const syncLinkedAction = actions.find(({ id }) => id === 'texelsmith_sync_linked_models');
const detachLinkedAction = actions.find(({ id }) => id === 'texelsmith_detach_linked_model');
assert.ok(importLinkedAction);
assert.ok(syncLinkedAction);
assert.ok(detachLinkedAction);
assert.equal(registeredGroupProperty.name, 'texelsmith_linked_model');
assert.equal(registeredGroupProperty.options.default, null);

const linkedModel = {
  meta: {format_version: '5.0', model_format: 'free'},
  resolution: {width: 16, height: 16},
  elements: [{
    name: 'wheel',
    type: 'cube',
    uuid: 'source-wheel',
    from: [5, 0, 0],
    to: [7, 2, 2],
    origin: [5, 0, 0],
    faces: {north: {texture: 0, uv: [0, 0, 16, 16]}},
  }],
  groups: [{
    uuid: 'source-parts',
    name: 'parts',
    texelsmith_linked_model: {path: '/portal/parts.bbmodel', texture_uuids: []},
  }],
  outliner: [{uuid: 'source-parts', children: ['source-wheel']}],
  textures: [{
    uuid: 'source-texture',
    name: 'wheel.png',
    relative_path: 'wheel.png',
    source: 'data:image/png;base64,d2hlZWw=',
  }],
};
importLinkedAction.options.click();
assert.ok(importFilesCallback);
importFilesCallback([{
  name: 'wheel.bbmodel',
  path: '/portal/wheel.bbmodel',
  content: JSON.stringify(linkedModel),
}]);

assert.equal(MockGroup.all.length, 2);
const linkedRoot = MockGroup.all.find((group) => group.texelsmith_linked_model);
const linkedElement = () => linkedRoot.children[0].children[0];
assert.equal(linkedRoot.name, 'wheel');
assert.equal(linkedRoot.children.length, 1);
assert.equal(linkedElement().name, 'wheel');
assert.equal(linkedElement().faces.north.texture, MockTexture.all[0].uuid);
assert.match(MockTexture.all[0].path, /\.png$/);
assert.equal(MockTexture.all[0].saved, true);
assert.equal(MockTexture.all[0].internal, true);
assert.equal(linkedRoot.texelsmith_linked_model.path, '/portal/wheel.bbmodel');
assert.equal(linkedRoot.texelsmith_linked_model.relative_path, '../../portal/wheel.bbmodel');
assert.deepEqual(linkedRoot.texelsmith_linked_model.texture_uuids, [MockTexture.all[0].uuid]);

const linkedTextureWatcherStops = MockTexture.all[0].stopWatcherCalls;
MockTexture.all[0].saved = false;
MockTexture.all[0].internal = false;
blockbenchListeners.get('load_project')({model: {}, path: '/workspace/models/host.bbmodel'});
assert.equal(MockTexture.all[0].saved, true);
assert.equal(MockTexture.all[0].internal, true);
assert.ok(MockTexture.all[0].stopWatcherCalls > linkedTextureWatcherStops);

importLinkedAction.options.click();
importFilesCallback([{
  name: 'wheel.bbmodel',
  path: '/portal/wheel.bbmodel',
  content: JSON.stringify(linkedModel),
}]);
const linkedRoots = MockGroup.all.filter((group) => group.texelsmith_linked_model?.path === '/portal/wheel.bbmodel');
assert.equal(linkedRoots.length, 2);
assert.equal(MockTexture.all.length, 1);
assert.equal(linkedRoots[1].children[0].children[0].faces.north.texture, MockTexture.all[0].uuid);

const savedLinkedModel = {
  groups: [{
    uuid: linkedRoot.uuid,
    texelsmith_linked_model: structuredClone(linkedRoot.texelsmith_linked_model),
  }],
  textures: [{uuid: MockTexture.all[0].uuid, path: '/portal/wheel.png'}],
};
projectCompileListener({model: savedLinkedModel});
assert.equal(savedLinkedModel.textures[0].source, 'data:image/png;base64,Y2FjaGVk');
assert.equal(savedLinkedModel.textures[0].path, undefined);

MockGroup.first_selected = undefined;
linkedElement().from[0] += 3;
linkedElement().to[0] += 3;
linkedElement().origin[0] += 3;
const updatedLinkedModel = structuredClone(linkedModel);
updatedLinkedModel.elements[0].name = 'updated_wheel';
updatedLinkedModel.textures[0].source = 'data:image/png;base64,dXBkYXRlZA==';
syncLinkedAction.options.click();
assert.ok(readFilesCallback);
readFilesCallback([{
  name: 'wheel.bbmodel',
  path: '/portal/wheel.bbmodel',
  content: JSON.stringify(updatedLinkedModel),
}]);
await new Promise((resolve) => setTimeout(resolve, 0));
readFilesCallback([{
  name: 'wheel.bbmodel',
  path: '/portal/wheel.bbmodel',
  content: JSON.stringify(updatedLinkedModel),
}]);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(MockGroup.all[0], linkedRoot);
assert.equal(linkedRoot.children.length, 1);
assert.equal(linkedElement().name, 'updated_wheel');
assert.deepEqual(Array.from(linkedElement().from), [8, 0, 0]);
assert.deepEqual(Array.from(linkedElement().to), [10, 2, 2]);
assert.deepEqual(Array.from(linkedElement().origin), [8, 0, 0]);
assert.equal(MockOutlinerElement.all.length, 2);
assert.equal(MockTexture.all.length, 1);
assert.equal(MockTexture.all[0].source, 'data:image/png;base64,dXBkYXRlZA==');
assert.equal(MockTexture.all[0].saved, true);
assert.equal(projectMergeCalls, 4);
assert.equal(undoFinishAction, 'Sync linked model wheel');
assert.equal(quickMessage, '2 linked models synced');

MockGroup.first_selected = linkedRoot;
bbmodelSourceAvailable = false;
importFilesCallback = undefined;
syncLinkedAction.options.click();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(importFilesCallback);
bbmodelSourceAvailable = true;
importFilesCallback([{
  name: 'wheel.bbmodel',
  path: '/new-portal/wheel.bbmodel',
  content: JSON.stringify(updatedLinkedModel),
}]);
assert.equal(linkedRoot.texelsmith_linked_model.path, '/new-portal/wheel.bbmodel');
assert.equal(linkedElement().name, 'updated_wheel');

assert.equal(detachLinkedAction.options.condition(), true);
detachLinkedAction.options.click();
assert.equal(linkedRoot.texelsmith_linked_model, null);
assert.equal(linkedElement().name, 'updated_wheel');

// Faces sharing one UV rect (even flipped) are packed and moved together.
const sharedTexture = { name: 'shared.png', canvas: { width: 16, height: 16 } };
const sharedCube = (uv) => ({
  from: [0, 0, 0],
  to: [2, 2, 2],
  preview_controller: { updateUV() {} },
  faces: { north: { uv, rotation: 0, getTexture: () => sharedTexture } },
});
const sharedA = sharedCube([0, 0, 2, 2]);
const sharedB = sharedCube([2, 2, 0, 0]);
const sharedC = sharedCube([4, 0, 6, 2]);
const sharedBlocker = sharedCube([0, 0, 2, 2]);
context.Cube.all.splice(0, context.Cube.all.length, sharedA, sharedB, sharedC, sharedBlocker);
context.Cube.selected.splice(0, context.Cube.selected.length, sharedA, sharedB, sharedC);
// The Materialize tab's Auto UV button runs the same pack as the action.
materialSettingsComponent.methods.autoUV.call(materialSettings);
const [ax1, ay1, ax2, ay2] = sharedA.faces.north.uv;
assert.notDeepEqual([ax1, ay1, ax2, ay2], [0, 0, 2, 2]);
assert.deepEqual(Array.from(sharedB.faces.north.uv), [ax2, ay2, ax1, ay1]);
assert.deepEqual(Array.from(sharedC.faces.north.uv), [4, 0, 6, 2]);
context.Cube.all.length = 0;
context.Cube.selected.length = 0;

// Clear overlay erases artist layers inside the selected faces only.
const overlayCube = {
  from: [0, 0, 0],
  to: [2, 2, 2],
  faces: { north: { uv: [2, 4, 6, 8], getTexture: () => assignedTexture } },
};
context.Cube.selected.splice(0, context.Cube.selected.length, overlayCube);
const clearsBeforeOverlay = originalLayerClears.length;
materialSettingsComponent.methods.clearOverlay.call(materialSettings);
assert.deepEqual(originalLayerClears.slice(clearsBeforeOverlay), [{ x: 2, y: 4, width: 4, height: 4 }]);
assert.equal(undoFinishAction, 'Clear overlay');
assert.equal(quickMessage, 'Cleared the overlay on 1 face');
assert.equal(assignedTexture.selected_layer.name, 'layer');
context.Cube.selected.length = 0;

registration.options.onunload();
assert.equal(deleted, true);
assert.equal(blockbenchListeners.has('load_project'), false);
assert.deepEqual(Object.keys(modes.options), ['edit', 'paint', 'pose']);
assert.equal(outlinerModes.includes('texelsmith_materialize'), false);
assert.equal(outlinerModes.includes('texelsmith_lighting'), false);
assert.equal(panelsById.textures.condition.modes.includes('texelsmith_materialize'), false);

console.log('TexelSmith plugin smoke test passed.');
