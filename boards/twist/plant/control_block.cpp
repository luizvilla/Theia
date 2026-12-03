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
 * accepted too: the one the setup declares is found at compile time. The
 * plant has one leg until the two-leg plant (V8): it takes leg 1's duty.
 */
#include "control.h"

#include <concepts>
#include <new>

namespace {
struct Context {
    bool initialized = false;
};

/* Leg 1's duty for `reference` given to every leg, whichever shape control.h declares. */
template <typename M>
float leg1_duty(float reference, const M &m)
{
    if constexpr (requires { { control_step(reference, m) } -> std::convertible_to<float>; }) {
        return static_cast<float>(control_step(reference, m));
    } else {
        const auto duties = control_step({reference, reference}, m);
        return static_cast<float>(duties.leg1);
    }
}
}

extern "C" {

unsigned ownstudio_cblock_contract() { return 1; }
unsigned ownstudio_cblock_inputs() { return 7; }
unsigned ownstudio_cblock_outputs() { return 1; }

void *pulsim_cblock_init(int n_in, int n_out)
{
    if (n_in != 7 || n_out != 1) return nullptr;
    auto *context = new (std::nothrow) Context;
    if (context) {
        control_init(100.0e-6F);
        context->initialized = true;
    }
    return context;
}

void pulsim_cblock_term(void *state)
{
    delete static_cast<Context *>(state);
}

void pulsim_cblock_step(const double *in, int n_in, double *out, int n_out,
                        double, double, void **state)
{
    auto *context = state ? static_cast<Context *>(*state) : nullptr;
    if (!context || !context->initialized || !in || !out || n_in != 7 || n_out != 1) {
        if (out && n_out > 0) out[0] = 0.0;
        return;
    }
    const Measurements measurements = {
        static_cast<float>(in[1]), static_cast<float>(in[2]),
        static_cast<float>(in[3]), static_cast<float>(in[4]),
        static_cast<float>(in[5]), static_cast<float>(in[6]),
    };
    out[0] = static_cast<double>(leg1_duty(static_cast<float>(in[0]), measurements));
}

}
