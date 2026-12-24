/**
 * Where a pop-up should be mounted. The Studio colours are set on the shell, so
 * one mounted straight into <body> stays dark in the light theme.
 */
export const themeHost = (): Element =>
  document.querySelector(".ui-studio") ?? document.body;
