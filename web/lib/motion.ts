import type { Transition } from "motion/react";

// Critically damped springs (bounce 0 == damping ratio 1.0). `visualDuration`
// plays the role of Apple's "response": how quickly the value arrives, not a
// fixed length. No overshoot anywhere: nothing in this app is flicked.
export const spring: Transition = { type: "spring", bounce: 0, visualDuration: 0.35 };
export const springFast: Transition = { type: "spring", bounce: 0, visualDuration: 0.24 };
export const springSlow: Transition = { type: "spring", bounce: 0, visualDuration: 0.5 };
