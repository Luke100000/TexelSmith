import type {VueConstructor} from 'vue';

export const MATERIALIZE_MODE_ID = 'texelsmith_materialize';

const MATERIALIZE_TOOL_ID = 'texelsmith_materialize_tool';
const SHARED_PANEL_IDS = ['outliner', 'textures'];

interface ModePanel {
    condition?: { modes?: string[] };
}

export function registerMaterializeTab(): () => void {
    if (typeof Mode === 'undefined' || typeof Tool === 'undefined') return () => undefined;

    const tool = new Tool(MATERIALIZE_TOOL_ID, {
        name: 'Materialize',
        description: 'Select cubes to assign materials',
        icon: 'palette',
        category: 'tools',
        toolbar: 'main_tools',
        transformerMode: 'hidden',
        modes: [MATERIALIZE_MODE_ID],
    });
    const mode = new Mode(MATERIALIZE_MODE_ID, {
        name: 'Materialize',
        icon: 'palette',
        default_tool: MATERIALIZE_TOOL_ID,
        category: 'navigate',
        condition: () => Boolean(Format?.edit_mode),
    });
    placeAfterEdit(mode);

    const patchedModes: string[][] = [];
    SHARED_PANEL_IDS.forEach((id) => {
        const modes = (Panels[id] as ModePanel | undefined)?.condition?.modes;
        if (!modes) return;
        modes.push(MATERIALIZE_MODE_ID);
        patchedModes.push(modes);
    });

    return () => {
        patchedModes.forEach((modes) => modes.splice(modes.indexOf(MATERIALIZE_MODE_ID), 1));
        // Projects remember their last mode and would fail to select a deleted one.
        ModelProject.all.forEach((project) => {
            if (project.mode === MATERIALIZE_MODE_ID) project.mode = 'edit';
        });
        mode.delete();
        tool.delete();
    };
}

function placeAfterEdit(mode: Mode): void {
    const {Vue} = globalThis as unknown as { Vue: VueConstructor };
    const keys = Object.keys(Modes.options);
    const others = keys.filter((key) => key !== 'edit' && key !== mode.id);
    [mode.id, ...others].forEach((key) => {
        const value = Modes.options[key];
        Vue.delete(Modes.options, key);
        Vue.set(Modes.options, key, value);
    });
}
