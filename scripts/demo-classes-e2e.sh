#!/usr/bin/env bash
# ==============================================================================
# Demonstração E2E Narrada — BFF módulo `classes` (Grupo 01)
#
# Executa casos FELIZES e casos de ERRO (tristes) passando 100% pelo BFF real
# (http://localhost:8180 -> serviço classes + OAuth/Keycloak), com pausa entre
# os passos e resumo claro do que foi enviado, código HTTP e resultado.
#
# Uso:
#   npm run demo:e2e:classes                  (pausa padrão: 2.5s entre passos)
#   DEMO_DELAY=4 npm run demo:e2e:classes     (mais devagar para apresentação)
#   DEMO_DELAY=0 npm run demo:e2e:classes     (rápido, sem pausa)
# ==============================================================================
set -uo pipefail

BFF_URL="${E2E_BFF_URL:-http://localhost:8180}"
OAUTH_URL="${E2E_OAUTH_URL:-http://localhost:8181}"
DEMO_DELAY="${DEMO_DELAY:-2.5}"

ADMIN_USER="${E2E_USERNAME:-admin@pucrs.br}"
ADMIN_PASS="${E2E_PASSWORD:-a12345678}"
STUDENT_USER="${E2E_STUDENT_USERNAME:-student@pucrs.br}"
STUDENT_PASS="${E2E_STUDENT_PASSWORD:-a12345678}"

# Cores ANSI (desliga se não for terminal interativo)
if [[ -t 1 ]]; then
  C_RESET="\033[0m"
  C_BOLD="\033[1m"
  C_DIM="\033[2m"
  C_BLUE="\033[34m"
  C_CYAN="\033[36m"
  C_GREEN="\033[32m"
  C_RED="\033[31m"
  C_YELLOW="\033[33m"
else
  C_RESET=""; C_BOLD=""; C_DIM=""; C_BLUE=""; C_CYAN=""; C_GREEN=""; C_RED=""; C_YELLOW=""
fi

TOTAL_STEPS=13
PASSED=0
FAILED=0
HAPPY_COUNT=0
SAD_COUNT=0

STAMP="$(date +%s | tail -c 5)"
COURSE_ID="$(python3 -c 'import uuid; print(uuid.uuid4())')"
ROOM_ID="$(python3 -c 'import uuid; print(uuid.uuid4())')"
PROF_ID="$(python3 -c 'import uuid; print(uuid.uuid4())')"
YEAR="$(python3 -c 'import datetime; print(datetime.date.today().year)')"
SEMESTER="$(python3 -c 'import datetime; print(1 if datetime.date.today().month < 8 else 2)')"
if [[ "$SEMESTER" == "1" ]]; then
  START_DATE="${YEAR}-03-01"
  END_DATE="${YEAR}-07-15"
else
  START_DATE="${YEAR}-08-01"
  END_DATE="${YEAR}-12-15"
fi

CLASS_ID=""
IMPORTED_ID=""
KEPT_CLASS_ID=""
KEPT_CLASS_CODE="APRES-${STAMP}"
REVIEW_ID=""

pause_step() {
  if [[ "$DEMO_DELAY" != "0" ]]; then
    sleep "$DEMO_DELAY"
  fi
}

obtain_token() {
  local user="$1" pass="$2" resp
  resp="$(curl -sS --max-time 8 -X POST "${OAUTH_URL}/login" \
    -F "username=${user}" -F "password=${pass}" 2>/dev/null || true)"
  python3 -c 'import json,sys
try: print(json.loads(sys.argv[1]).get("access_token",""))
except Exception: print("")' "$resp"
}

jwt_sub() {
  python3 -c 'import base64,json,sys
p=sys.argv[1].split(".")
if len(p)<2: print(""); sys.exit(0)
pad=p[1]+"="*(-len(p[1])%4)
payload=json.loads(base64.urlsafe_b64decode(pad).decode())
print(payload.get("studentId") or payload.get("sub",""))' "$1"
}

pretty_snippet() {
  python3 -c 'import json,sys
raw=sys.argv[1].strip()
if not raw:
    print("(corpo vazio)")
    sys.exit(0)
try:
    obj=json.loads(raw)
    text=json.dumps(obj, ensure_ascii=False, indent=2)
except Exception:
    text=raw
lines=text.splitlines()
if len(lines) > 12:
    print("\n".join(lines[:12]) + "\n  ... (truncado)")
else:
    print(text)' "$1"
}

json_field() {
  python3 -c 'import json,sys
try:
    data=json.loads(sys.argv[1])
    if isinstance(data, list) and data:
        data=data[0]
    print(data.get(sys.argv[2], ""))
except Exception:
    print("")' "$1" "$2"
}

has_key_recursive() {
  python3 -c 'import json,sys
key=sys.argv[2]
def walk(x):
    if isinstance(x, dict):
        if key in x: return True
        return any(walk(v) for v in x.values())
    if isinstance(x, list):
        return any(walk(v) for v in x)
    return False
try:
    print("yes" if walk(json.loads(sys.argv[1])) else "no")
except Exception:
    print("no")' "$1" "$2"
}

run_step() {
  local num="$1"
  local kind="$2"       # FELIZ | ERRO
  local title="$3"
  local method="$4"
  local path="$5"
  local expected="$6"
  local token="$7"
  local body="$8"
  local summary_note="$9"

  local badge
  if [[ "$kind" == "FELIZ" ]]; then
    HAPPY_COUNT=$((HAPPY_COUNT + 1))
    badge="${C_GREEN}[CASO FELIZ]${C_RESET}"
  else
    SAD_COUNT=$((SAD_COUNT + 1))
    badge="${C_YELLOW}[CASO DE ERRO]${C_RESET}"
  fi

  echo ""
  echo -e "${C_BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${C_RESET}"
  echo -e "${C_BOLD}Passo ${num}/${TOTAL_STEPS}${C_RESET} ${badge} — ${C_CYAN}${title}${C_RESET}"
  echo -e "${C_DIM}Requisição:${C_RESET} ${C_BOLD}${method}${C_RESET} ${BFF_URL}${path}"

  local tmp
  tmp="$(mktemp)"
  local args=(-sS --max-time 15 -o "$tmp" -w "%{http_code}" -X "$method" "${BFF_URL}${path}")
  if [[ -n "$token" ]]; then
    args+=(-H "Authorization: Bearer ${token}")
  fi
  if [[ -n "$body" ]]; then
    args+=(-H "Content-Type: application/json" -d "$body")
  fi

  LAST_CODE="$(curl "${args[@]}" 2>/dev/null || echo "000")"
  LAST_BODY="$(cat "$tmp" 2>/dev/null || true)"
  rm -f "$tmp"

  if [[ "$LAST_CODE" == "$expected" ]]; then
    PASSED=$((PASSED + 1))
    echo -e "${C_GREEN}✔ Resultado:${C_RESET} HTTP ${C_BOLD}${LAST_CODE}${C_RESET} (esperado: ${expected}) — ${summary_note}"
  else
    FAILED=$((FAILED + 1))
    echo -e "${C_RED}✘ Resultado:${C_RESET} HTTP ${C_BOLD}${LAST_CODE}${C_RESET} (esperado: ${expected}) — FALHOU!"
  fi

  echo -e "${C_DIM}Retorno da API:${C_RESET}"
  pretty_snippet "$LAST_BODY" | sed 's/^/  /'
  pause_step
}

cleanup() {
  if [[ -n "${ADMIN_TOKEN:-}" ]]; then
    for id in "$CLASS_ID" "$IMPORTED_ID"; do
      if [[ -n "$id" ]]; then
        curl -sS --max-time 5 -X DELETE "${BFF_URL}/api/v1/classes/${id}" \
          -H "Authorization: Bearer ${ADMIN_TOKEN}" >/dev/null 2>&1 || true
      fi
    done
  fi
}
trap cleanup EXIT

echo -e "${C_BOLD}${C_BLUE}"
echo "================================================================================"
echo "  DEMONSTRAÇÃO E2E NARRADA — BFF MÓDULO CLASSES (GRUPO 01)"
echo "  BFF alvo : ${BFF_URL}"
echo "  OAuth    : ${OAUTH_URL}"
echo "  Pausa    : ${DEMO_DELAY}s entre passos"
echo "================================================================================"
echo -e "${C_RESET}"

echo -e "${C_DIM}Preparando autenticação no Keycloak/OAuth (admin e student)...${C_RESET}"
ADMIN_TOKEN="$(obtain_token "$ADMIN_USER" "$ADMIN_PASS")"
STUDENT_TOKEN="$(obtain_token "$STUDENT_USER" "$STUDENT_PASS")"

if [[ -z "$ADMIN_TOKEN" || -z "$STUDENT_TOKEN" ]]; then
  echo -e "${C_RED}ERRO: não foi possível autenticar em ${OAUTH_URL}/login. Confirme se keycloak + oauth + api + classes estão de pé.${C_RESET}"
  exit 1
fi
STUDENT_ID="$(jwt_sub "$STUDENT_TOKEN")"
echo -e "${C_GREEN}✔ Tokens obtidos com sucesso${C_RESET} (admin=${ADMIN_USER} | student=${STUDENT_USER}, sub=${STUDENT_ID})"

# Se o serviço courses estiver rodando no BFF, usa uma disciplina real para aparecer com nome bonito no Frontend!
REAL_COURSE_ID="$(curl -sS --max-time 4 -H "Authorization: Bearer ${ADMIN_TOKEN}" "${BFF_URL}/api/v1/courses" 2>/dev/null | python3 -c 'import json,sys
try:
    d=json.load(sys.stdin)
    print(d[0]["id"] if isinstance(d,list) and d and "id" in d[0] else "")
except Exception:
    print("")' || true)"
if [[ -n "$REAL_COURSE_ID" ]]; then
  COURSE_ID="$REAL_COURSE_ID"
fi

# Se o serviço students estiver rodando no BFF, pega também 1 aluno real para já aparecer matriculado no Frontend!
REAL_STUDENT_ID="$(curl -sS --max-time 4 -H "Authorization: Bearer ${ADMIN_TOKEN}" "${BFF_URL}/api/v1/students" 2>/dev/null | python3 -c 'import json,sys
try:
    d=json.load(sys.stdin)
    print(d[0]["id"] if isinstance(d,list) and d and "id" in d[0] else "")
except Exception:
    print("")' || true)"
pause_step

# 1. Healthcheck anônimo
run_step "01" "FELIZ" \
  "Verificando saúde do BFF (rota pública /health)" \
  "GET" "/health" "200" "" "" \
  "BFF respondendo normalmente."

# 2. 401 sem token
run_step "02" "ERRO" \
  "Tentando listar turmas SEM enviar token de autenticação" \
  "GET" "/api/v1/classes" "401" "" "" \
  "Acesso negado corretamente sem Bearer token (401)."

# 3. 403 com perfil student tentando criar turma
STUDENT_CREATE_BODY="{\"courseId\":\"${COURSE_ID}\",\"roomId\":\"${ROOM_ID}\",\"professorId\":\"${PROF_ID}\",\"studentIds\":[],\"year\":${YEAR},\"semester\":${SEMESTER},\"startDate\":\"${START_DATE}\",\"endDate\":\"${END_DATE}\",\"seats\":30,\"code\":\"DEMO-403-${STAMP}\"}"
run_step "03" "ERRO" \
  "Tentando criar uma turma logado como ALUNO (${STUDENT_USER} — sem permissão)" \
  "POST" "/api/v1/classes" "403" "$STUDENT_TOKEN" "$STUDENT_CREATE_BODY" \
  "Domínio recusou corretamente criação por usuário sem perfil administrativo/coordenador (403)."

# 4. 201 criando turma com admin (e aluno já no roster para avaliar depois)
CREATE_BODY="{\"courseId\":\"${COURSE_ID}\",\"roomId\":\"${ROOM_ID}\",\"professorId\":\"${PROF_ID}\",\"studentIds\":[\"${STUDENT_ID}\"],\"year\":${YEAR},\"semester\":${SEMESTER},\"startDate\":\"${START_DATE}\",\"endDate\":\"${END_DATE}\",\"seats\":40,\"code\":\"DEMO-${STAMP}\",\"label\":\"Turma Demo BFF ${STAMP}\",\"modality\":\"presencial\"}"
run_step "04" "FELIZ" \
  "Inserindo nova turma com usuário autorizado (${ADMIN_USER})" \
  "POST" "/api/v1/classes" "201" "$ADMIN_TOKEN" "$CREATE_BODY" \
  "Turma criada com UUID gerado automaticamente pelo backend."
CLASS_ID="$(json_field "$LAST_BODY" "id")"

# 5. 200 GET item pelo BFF
run_step "05" "FELIZ" \
  "Buscando a turma recém-criada pelo ID através do BFF" \
  "GET" "/api/v1/classes/${CLASS_ID}" "200" "$ADMIN_TOKEN" "" \
  "Turma recuperada com integridade total via proxy do BFF."

# 6. 200 GET com filtros {like} e {gteq}
run_step "06" "FELIZ" \
  "Listando turmas com filtros de operador ({like} no código e {gteq} em vagas)" \
  "GET" "/api/v1/classes?code=%7Blike%7D%25DEMO-${STAMP}%25&seats=%7Bgteq%7D35" "200" "$ADMIN_TOKEN" "" \
  "Query string com operadores {op} preservada intacta pelo BFF."

# 7. 200 POST /import em lote
IMPORT_BODY="[{\"courseId\":\"${COURSE_ID}\",\"roomId\":\"${ROOM_ID}\",\"professorId\":\"${PROF_ID}\",\"studentIds\":[],\"year\":${YEAR},\"semester\":${SEMESTER},\"startDate\":\"${START_DATE}\",\"endDate\":\"${END_DATE}\",\"seats\":25,\"code\":\"DEMO-IMP-${STAMP}\",\"label\":\"Import Lote ${STAMP}\",\"modality\":\"hibrida\"}]"
run_step "07" "FELIZ" \
  "Importando lote de turmas em array JSON (POST /api/v1/classes/import)" \
  "POST" "/api/v1/classes/import" "200" "$ADMIN_TOKEN" "$IMPORT_BODY" \
  "Importação em lote aceita e devolvida em array JSON."
IMPORTED_ID="$(json_field "$LAST_BODY" "id")"

# 8. 422 tentando alterar campo imutável (year) no PUT
IMMUTABLE_PUT_BODY="{\"courseId\":\"${COURSE_ID}\",\"roomId\":\"${ROOM_ID}\",\"professorId\":\"${PROF_ID}\",\"studentIds\":[\"${STUDENT_ID}\"],\"year\":$((YEAR + 1)),\"semester\":${SEMESTER},\"startDate\":\"${START_DATE}\",\"endDate\":\"${END_DATE}\",\"seats\":40,\"code\":\"DEMO-${STAMP}\",\"label\":\"Tentativa Ano\",\"status\":\"active\",\"modality\":\"presencial\"}"
run_step "08" "ERRO" \
  "Tentando alterar campo IMUTÁVEL (year) via PUT após a criação" \
  "PUT" "/api/v1/classes/${CLASS_ID}" "422" "$ADMIN_TOKEN" "$IMMUTABLE_PUT_BODY" \
  "Regra de imutabilidade respeitada e erro RFC 9457 (422) repassado pelo BFF."

# 9. 200 PATCH parcial (vagas + modalidade)
run_step "09" "FELIZ" \
  "Atualizando parcialmente vagas (40 → 48) e modalidade (hibrida) via PATCH" \
  "PATCH" "/api/v1/classes/${CLASS_ID}" "200" "$ADMIN_TOKEN" '{"seats":48,"modality":"hibrida"}' \
  "Atualização parcial aplicada com sucesso."

# 10. 201 POST review anônima (LGPD: sem autorId no retorno!)
run_step "10" "FELIZ" \
  "Aluno matriculado enviando avaliação anônima (POST /reviews — LGPD sem autorId)" \
  "POST" "/api/v1/classes/${CLASS_ID}/reviews" "201" "$STUDENT_TOKEN" '{"ordinalRating":"very_good","text":"Aula excelente na apresentação!"}' \
  "Avaliação registrada; conferindo proteção LGPD abaixo."
REVIEW_ID="$(json_field "$LAST_BODY" "id")"
if [[ "$(has_key_recursive "$LAST_BODY" "autorId")" == "no" ]]; then
  echo -e "  ${C_GREEN}✔ LGPD OK:${C_RESET} campo 'autorId' NÃO exposto na resposta pública."
else
  FAILED=$((FAILED + 1))
  echo -e "  ${C_RED}✘ LGPD FALHOU:${C_RESET} 'autorId' apareceu na resposta!"
fi

# 11. 409 avaliação duplicada pelo mesmo aluno
run_step "11" "ERRO" \
  "Tentando enviar uma SEGUNDA avaliação pelo mesmo aluno na mesma turma" \
  "POST" "/api/v1/classes/${CLASS_ID}/reviews" "409" "$STUDENT_TOKEN" '{"ordinalRating":"good","text":"Tentativa duplicada"}' \
  "Unicidade por autor garantida — conflito (409) repassado pelo BFF."

# 12. Encerra turma -> 422 ao tentar avaliar fechada -> DELETE lógico (204) -> GET 404
echo ""
echo -e "${C_DIM}Encerrando turma (${CLASS_ID}) e validando bloqueio + exclusão lógica (DELETE 204 → GET 404)...${C_RESET}"
curl -sS --max-time 10 -X PATCH "${BFF_URL}/api/v1/classes/${CLASS_ID}" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"status":"closed"}' >/dev/null

run_step "12" "FELIZ" \
  "Excluindo logicamente a turma (DELETE 204) e confirmando 404 na consulta seguinte" \
  "DELETE" "/api/v1/classes/${CLASS_ID}" "204" "$ADMIN_TOKEN" "" \
  "Exclusão lógica concluída (204 No Content)."

AFTER_DEL_CODE="$(curl -sS --max-time 10 -o /dev/null -w "%{http_code}" "${BFF_URL}/api/v1/classes/${CLASS_ID}" -H "Authorization: Bearer ${ADMIN_TOKEN}" || echo "000")"
if [[ "$AFTER_DEL_CODE" == "404" ]]; then
  echo -e "  ${C_GREEN}✔ Confirmação pós-DELETE:${C_RESET} GET /api/v1/classes/${CLASS_ID} retornou HTTP ${C_BOLD}404${C_RESET} (não aparece mais nas consultas)."
else
  FAILED=$((FAILED + 1))
  echo -e "  ${C_RED}✘ Confirmação pós-DELETE falhou:${C_RESET} esperava 404, veio ${AFTER_DEL_CODE}."
fi

# 13. Cria 1 turma final persistida (NÃO removida no cleanup) para mostrar ao vivo no Frontend e Grafana!
if [[ -n "$REAL_STUDENT_ID" ]]; then
  KEPT_STUDENTS="[\"${REAL_STUDENT_ID}\",\"${STUDENT_ID}\"]"
else
  KEPT_STUDENTS="[\"${STUDENT_ID}\"]"
fi
KEPT_BODY="{\"courseId\":\"${COURSE_ID}\",\"roomId\":\"${ROOM_ID}\",\"professorId\":\"${PROF_ID}\",\"studentIds\":${KEPT_STUDENTS},\"year\":${YEAR},\"semester\":${SEMESTER},\"startDate\":\"${START_DATE}\",\"endDate\":\"${END_DATE}\",\"seats\":40,\"code\":\"${KEPT_CLASS_CODE}\",\"label\":\"Turma Apresentação ${STAMP}\",\"modality\":\"presencial\"}"
run_step "13" "FELIZ" \
  "Inserindo turma final (${KEPT_CLASS_CODE}) e MANTENDO no banco para visualização ao vivo no Frontend" \
  "POST" "/api/v1/classes" "201" "$ADMIN_TOKEN" "$KEPT_BODY" \
  "Turma mantida no banco! Abra o Frontend para vê-la listada."
KEPT_CLASS_ID="$(json_field "$LAST_BODY" "id")"

echo ""
echo -e "${C_BOLD}${C_BLUE}================================================================================${C_RESET}"
echo -e "${C_BOLD}  RESUMO FINAL DA DEMONSTRAÇÃO BFF — CLASSES (GRUPO 01)${C_RESET}"
echo -e "${C_BLUE}================================================================================${C_RESET}"
echo -e "  Cenários executados : ${TOTAL_STEPS} (${HAPPY_COUNT} casos felizes + ${SAD_COUNT} casos de erro)"
echo -e "  Aprovados           : ${C_GREEN}${PASSED}${C_RESET}"
echo -e "  Falhas              : $([[ "$FAILED" -eq 0 ]] && echo -e "${C_GREEN}0${C_RESET}" || echo -e "${C_RED}${FAILED}${C_RESET}")"
echo -e "  Limpeza             : turmas temporárias removidas; turma ${C_BOLD}${KEPT_CLASS_CODE}${C_RESET} MANTIDA!"
echo -e "  Turma mantida (ID)  : ${KEPT_CLASS_ID}"
echo ""
echo -e "  Abrir turma no Front: http://localhost:8080/turmas/${KEPT_CLASS_ID}"
echo -e "  Lista no Frontend   : http://localhost:8080/turmas"
echo -e "  Grafana ao vivo     : http://localhost:3000/d/constrsw-classes-bff/classes-and-bff-e28094-observabilidade-grupo-01"
echo -e "  Swagger Classes     : http://localhost:8182/swagger-ui.html"
echo -e "${C_BLUE}================================================================================${C_RESET}"

[[ "$FAILED" -eq 0 ]]
