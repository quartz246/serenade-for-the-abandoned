#!/bin/bash
# One-time: let Kiro Crew run its agent sandbox on this machine (AppArmor profile on Crew's own launcher only).
# Asks for your sudo password once.
set -e
K=/home/user/.kiro/crew-venv/bin/kirocrew
"$K" sandbox install-profile --path "$K"
"$K" sandbox status --path "$K"
"$K" doctor | grep -i -E "sandbox|gateway|kiro-cli"
