/* SPDX-License-Identifier: LGPL-2.1 */
/**
 * #53: Pulsim 2.1 resumes a run with a native C-Block only when the library
 * exports pulsim_cblock_save / pulsim_cblock_restore.  The board's wrapper
 * (boards/twist/plant/control_block.cpp) has its own; a setup made before
 * keeps an older copy without them.  These weak ones stand in for it.
 *
 * They save nothing.  The block's state stays in the loaded library, and the
 * runner resumes only from its own last snapshot, so there is nothing to put
 * back.  A wrapper that defines the pair wins at link time.
 */
extern "C" {

__attribute__((weak)) long pulsim_cblock_save(void *, void *, long) { return 0; }

__attribute__((weak)) long pulsim_cblock_restore(void *, const void *, long n) { return n == 0 ? 0 : 1; }

}
