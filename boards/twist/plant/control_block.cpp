/* SPDX-License-Identifier: LGPL-2.1 */
/**
 * Thin Pulsim C-Block ABI around a setup's unchanged control_step().
 *
 * The runner compiles this file beside src/control.cpp.  It contains no
 * controller or hardware policy: only ABI checks and type conversion.
 *
 * V7 (ADR 0018, Q274): control_step takes a reference per leg and returns a
 * duty per leg, `Duties control_step(const References &, const Measurements &)`.
 * The older shape, `float control_step(float, const Measurements &)`, is
 * accepted too: the one the setup declares is found at compile time.
 *
 * V8 (Q269): the plant has both legs, so the block gives a duty per leg; the
 * older shape's one duty goes to both.
 *
 * V9 (Q255): the control period is setup_routine()'s (task.createCritical),
 * given by the runner through ownstudio_cblock_configure() before Pulsim
 * starts the block; 100 µs when nobody gives one.
 *
 * Pulsim 2.1 resumes a run (resume_from) only when the block can save and
 * restore its state: pulsim_cblock_save / pulsim_cblock_restore copy the
 * wrapper's Context.  The statics of the setup's control.cpp are not in it:
 * a resumed run continues from them as the library holds them, which is the
 * state the previous segment left, because the runner only resumes from its
 * own last snapshot.  A new run (not a resume) calls pulsim_cblock_init
 * again, so control_init() runs again; a static that control_init() does
 * not set keeps its value.
 */
#include "control.h"

#include <concepts>
#include <cstring>
#include <new>

namespace {
struct Context {
    bool initialized = false;
};

double control_period_s = 100.0e-6;

/* Each leg's duty for `reference` given to every leg, whichever shape control.h declares. */
template <typename M>
void leg_duties(float reference, const M &m, double *out)
{
    if constexpr (requires { { control_step(reference, m) } -> std::convertible_to<float>; }) {
        out[0] = out[1] = static_cast<double>(control_step(reference, m));
    } else {
        const auto duties = control_step({reference, reference}, m);
        out[0] = static_cast<double>(duties.leg1);
        out[1] = static_cast<double>(duties.leg2);
    }
}
}

extern "C" {

unsigned ownstudio_cblock_contract() { return 1; }
void ownstudio_cblock_configure(double period_s) { control_period_s = period_s; }
unsigned ownstudio_cblock_inputs() { return 7; }
unsigned ownstudio_cblock_outputs() { return 2; }

void *pulsim_cblock_init(int n_in, int n_out)
{
    if (n_in != 7 || n_out != 2) return nullptr;
    auto *context = new (std::nothrow) Context;
    if (context) {
        control_init(static_cast<float>(control_period_s));
        context->initialized = true;
    }
    return context;
}

void pulsim_cblock_term(void *state)
{
    delete static_cast<Context *>(state);
}

long pulsim_cblock_save(void *state, void *buf, long cap)
{
    if (!state) return -1;
    const long size = static_cast<long>(sizeof(Context));
    if (buf && cap >= size) std::memcpy(buf, state, sizeof(Context));
    return size;
}

long pulsim_cblock_restore(void *state, const void *buf, long n)
{
    if (!state || !buf || n != static_cast<long>(sizeof(Context))) return 1;
    std::memcpy(state, buf, sizeof(Context));
    return 0;
}

void pulsim_cblock_step(const double *in, int n_in, double *out, int n_out,
                        double, double, void **state)
{
    auto *context = state ? static_cast<Context *>(*state) : nullptr;
    if (!context || !context->initialized || !in || !out || n_in != 7 || n_out != 2) {
        for (int i = 0; out && i < n_out; i++) out[i] = 0.0;
        return;
    }
    const Measurements measurements = {
        static_cast<float>(in[1]), static_cast<float>(in[2]),
        static_cast<float>(in[3]), static_cast<float>(in[4]),
        static_cast<float>(in[5]), static_cast<float>(in[6]),
    };
    leg_duties(static_cast<float>(in[0]), measurements, out);
}

}
