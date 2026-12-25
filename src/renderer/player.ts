/** Ce que le lecteur audio partage avec le lecteur d'EPUB, sans passer par un rendu à chaque instant. */
export const player = {
  item: "", file: "", paused: true,
  time: () => 0,
  seek: (_file: string, _t: number) => {},
};
