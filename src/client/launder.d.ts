declare module 'launder' {
  export function naughtyHref(
    value: string,
    options: { allowedSchemes: string[]; allowProtocolRelative: boolean },
  ): boolean;
}
