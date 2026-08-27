const DEFAULT_RANGE = 15;
const DEFAULT_STEP = 2.25;

type RotatableNode = (Group | OutlinerElement) & {rotation: [number, number, number]};
type RotationSettings = {range: number; step: number; traverse: boolean};

function selectedRotatableNodes(traverse: boolean): RotatableNode[] {
    const selectedGroups = new Set(Group.selected);
    const selected = [...Outliner.selected, ...Group.selected].filter((node) =>
        !node.getAllAncestors().some((ancestor) => ancestor instanceof Group && selectedGroups.has(ancestor)),
    );
    const nodes = new Set<OutlinerNode>(selected);
    if (traverse) selected.forEach((node) => {
        if (node instanceof Group) node.forEachChild((child) => nodes.add(child));
    });
    return [...nodes].filter((node): node is RotatableNode =>
        Array.isArray((node as {rotation?: unknown}).rotation),
    );
}

export function registerRandomizeRotationAction(): () => void {
    let openDialog: Dialog | undefined;
    const action = new Action('texelsmith_randomize_rotation', {
        name: 'Randomize Rotation',
        description: 'Preview and apply randomized rotation to selected objects',
        icon: 'casino',
        category: 'edit',
        condition: () => selectedRotatableNodes(false).length > 0,
        click() {
            openDialog?.cancel();
            const direct = new Set(selectedRotatableNodes(false));
            const nodes = selectedRotatableNodes(true);
            const original = new Map(nodes.map((node) => [node, [...node.rotation] as [number, number, number]]));
            const random = new Map(nodes.map((node) => [
                node,
                node.rotation.map(() => Math.random()) as [number, number, number],
            ]));
            const groups = nodes.filter((node): node is Group & RotatableNode => node instanceof Group);
            const elements = nodes.filter((node): node is OutlinerElement & RotatableNode => !(node instanceof Group));
            let settled = false;

            const preview = (values: RotationSettings): void => {
                const range = Math.max(0, Number(values.range) || 0);
                const step = Math.max(0.25, Number(values.step) || DEFAULT_STEP);
                const steps = Math.floor(range / step);
                const targets = values.traverse ? new Set(nodes) : direct;
                nodes.forEach((node) => node.rotation.forEach((_, axis) => {
                    const offset = targets.has(node)
                        ? (Math.floor(random.get(node)![axis]! * (steps * 2 + 1)) - steps) * step
                        : 0;
                    node.rotation[axis] = original.get(node)![axis]! + offset;
                }));
                Canvas.updateAllBones();
                Canvas.updateAllPositions();
            };
            const finish = (apply: boolean): void => {
                if (settled) return;
                settled = true;
                if (apply) Undo.finishEdit('Randomize rotation');
                else Undo.cancelEdit(true);
            };

            Undo.initEdit({elements, groups});
            openDialog = new Dialog({
                id: 'texelsmith_randomize_rotation_dialog',
                title: 'Randomize Rotation',
                buttons: ['Apply', 'Close'],
                confirmIndex: 0,
                cancelIndex: 1,
                form: {
                    range: {label: 'Range (±°)', type: 'range', value: DEFAULT_RANGE, min: 0, max: 180, step: 0.25},
                    step: {label: 'Step Size', type: 'range', value: DEFAULT_STEP, min: 0.25, max: 15, step: 0.25},
                    traverse: {label: 'Traverse to children', type: 'checkbox', value: false},
                },
                onFormChange: (values) => preview(values as RotationSettings),
                onConfirm(values) {
                    preview(values as RotationSettings);
                    finish(true);
                },
                onCancel: () => finish(false),
                onClose() {
                    finish(false);
                    openDialog = undefined;
                },
            }).show();
            preview({range: DEFAULT_RANGE, step: DEFAULT_STEP, traverse: false});
        },
    });
    MenuBar.menus.tools.addAction(action);
    return () => {
        openDialog?.cancel();
        action.delete();
    };
}
