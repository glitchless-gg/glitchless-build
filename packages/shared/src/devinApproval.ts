// The renderer and the isolated desktop preload must agree on the complete
// message. Never extract approval from a sentence, transcript or quoted text.
export function approvesDevinFive(text: string) {
  return /^(?:(?:yes|go ahead),? +)?(?:i +)?approve(?:d)? +(?:devin +)?(?:for +)?(?:(?:up to|the) +)?(?:5|five) +acus?[.!]?$/i.test(
    text.trim(),
  );
}
