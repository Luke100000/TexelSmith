export type AutoUVCubeSize = readonly [number, number, number];

export function getAutoUVFaceSize(
    size: AutoUVCubeSize,
    direction: string,
    rotation = 0,
): [number, number] | undefined {
    const [sizeX, sizeY, sizeZ] = size;
    let faceSize: [number, number] | undefined;

    switch (direction) {
        case 'north':
        case 'south':
            faceSize = [sizeX, sizeY];
            break;
        case 'east':
        case 'west':
            faceSize = [sizeZ, sizeY];
            break;
        case 'up':
        case 'down':
            faceSize = [sizeX, sizeZ];
            break;
        default:
            return undefined;
    }

    return rotation === 90 || rotation === 270
        ? [faceSize[1], faceSize[0]]
        : faceSize;
}
