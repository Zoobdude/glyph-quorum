/** MIME type carried when a file tile in the sidebar is dragged onto the editor. */
export const ASSET_DRAG_TYPE = 'application/x-glyph-asset'

export const isImageName = (name: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(name)

/** Typst markup that places an uploaded image. */
export const imageMarkup = (name: string) => `#image("${name}", width: 80%)`
