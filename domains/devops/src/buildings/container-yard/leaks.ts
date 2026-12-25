import { digest } from './docker';

/**
 * Where a secret ends up after a build. A stage is a list of steps, each step
 * is one layer that adds and removes files, and a removal only hides what an
 * earlier layer still contains. An image holds the layers of the last stage;
 * a registry cache exported with `mode=max` holds the layers of every stage.
 */

export const TOKEN_FILE = '/app/.npmrc';
export const TOKEN = 'npm_x9Fz…';

export interface Step {
  instruction: string;
  adds?: string[];
  removes?: string[];
}

export interface Stage {
  name: string;
  steps: Step[];
}

export interface StageLayer extends Step {
  stage: string;
  digest: string;
}

export type CacheMode = 'none' | 'min' | 'max';

export interface BuildOutput {
  /** Layers of the image, oldest first. */
  image: StageLayer[];
  /** Layers in the exported cache. */
  cache: StageLayer[];
}

function layersOf(stage: Stage): StageLayer[] {
  let parent = stage.name;
  // Only steps that touch files produce a layer; the others change the image config.
  return stage.steps
    .filter((step) => (step.adds?.length ?? 0) + (step.removes?.length ?? 0) > 0)
    .map((step) => {
      parent = digest(`${parent}|${step.instruction}`);
      return { ...step, stage: stage.name, digest: parent };
    });
}

export function buildOutput(stages: Stage[], cacheMode: CacheMode): BuildOutput {
  const all = stages.map(layersOf);
  const image = all[all.length - 1] ?? [];
  return { image, cache: cacheMode === 'max' ? all.flat() : cacheMode === 'min' ? image : [] };
}

/** What a process in the container sees: later layers hide what earlier ones added. */
export function visible(layers: StageLayer[]): string[] {
  const files = new Set<string>();
  for (const layer of layers) {
    layer.removes?.forEach((path) => files.delete(path));
    layer.adds?.forEach((path) => files.add(path));
  }
  return [...files];
}

/** The layers whose tarball contains a path, whether or not it is still visible. */
export function layersWith(layers: StageLayer[], path: string): StageLayer[] {
  return layers.filter((layer) => layer.adds?.includes(path));
}
