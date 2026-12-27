import type { Plugin } from 'rolldown';

/** Takes the comments and the indentation out of the shaders in a bundle, which are plain text to it. */
export function minifyShaders(): Plugin {
  return {
    name: 'koota:minify-shaders',
    transform: {
      order: 'pre',
      filter: { code: /\/\* wgsl \*\/ `/ },
      handler: (code) =>
        code.replace(/\/\* wgsl \*\/ (`[^`]*`)/g, (_, shader: string) =>
          shader
            .replace(/\/\/.*/g, '')
            .replace(/\s+/g, ' ')
            .replace(/ ?([^\w ]) ?/g, '$1')
        ),
    },
  };
}
