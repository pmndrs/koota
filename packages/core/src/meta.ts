/** The local declaration and its original source location, supplied by development tooling. */
export type DefinitionMeta = {
  readonly name: string;
  readonly source: {
    readonly file: string;
    /** One-based line of the factory call. */
    readonly line: number;
    /** Zero-based column of the factory call. */
    readonly column: number;
  };
};
