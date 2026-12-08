import type {VueConstructor} from 'vue';

const SHARED_PANEL_IDS = ['outliner', 'textures'];

interface ModePanel {
    condition?: { modes?: string[] };
}

interface ModeTabOptions {
    id: string;
    name: string;
    icon: string;
    description: string;
    /** Mode the tab is placed right after. */
    after: string;
}

/** Registers a mode tab with its own tool that shows the outliner and texture panels. */
export function registerModeTab({id, name, icon, description, after}: ModeTabOptions): () => void {
    if (typeof Mode === 'undefined' || typeof Tool === 'undefined') return () => undefined;

    const toolId = `${id}_tool`;
    const tool = new Tool(toolId, {
        name,
        description,
        icon,
        category: 'tools',
        toolbar: 'main_tools',
        transformerMode: 'hidden',
        modes: [id],
    });
    const mode = new Mode(id, {
        name,
        icon,
        default_tool: toolId,
        category: 'navigate',
        condition: () => Boolean(Format?.edit_mode),
    });
    placeAfter(mode, after);

    const patchedModes: string[][] = [];
    SHARED_PANEL_IDS.forEach((panelId) => {
        const modes = (Panels[panelId] as ModePanel | undefined)?.condition?.modes;
        if (!modes) return;
        modes.push(id);
        patchedModes.push(modes);
    });

    return () => {
        patchedModes.forEach((modes) => modes.splice(modes.indexOf(id), 1));
        // Projects remember their last mode and would fail to select a deleted one.
        ModelProject.all.forEach((project) => {
            if (project.mode === id) project.mode = 'edit';
        });
        mode.delete();
        tool.delete();
    };
}

function placeAfter(mode: Mode, anchor: string): void {
    const {Vue} = globalThis as unknown as { Vue: VueConstructor };
    const keys = Object.keys(Modes.options).filter((key) => key !== mode.id);
    const rest = keys.slice(keys.indexOf(anchor) + 1);
    [mode.id, ...rest].forEach((key) => {
        const value = Modes.options[key];
        Vue.delete(Modes.options, key);
        Vue.set(Modes.options, key, value);
    });
}
