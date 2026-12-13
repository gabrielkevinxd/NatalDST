#!/bin/bash
# corre todas as suites em sequência e guarda a saída em verificacao/grupo-v3/suites/
cd "$(dirname "$0")"
OUT=../../verificacao/grupo-v3/suites; mkdir -p "$OUT"
for s in correcoes-servidor correcoes-cliente e2e-individual e2e-toque grupo-v3 grupo-v2-shots textos-v3-shots grupo-v3-shots e2e-grupo; do
  echo "=== $s $(date +%T)"
  node $s.mjs > "$OUT/$s.txt" 2>&1; code=$?
  echo "$s exit=$code $(grep -E 'OK em|verificações OK|/[0-9]+ OK|passaram|[0-9]+/[0-9]+' "$OUT/$s.txt" | tail -1)"
done
echo "=== fim $(date +%T)"
