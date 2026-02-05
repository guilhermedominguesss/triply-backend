# Roamly API

Backend da Roamly com geração de roteiros, geocoding, rotas e persistência no Supabase.

## Rodar localmente

1. Instale dependências:
```bash
npm install
```

2. Configure o `.env` com as chaves necessárias (sem expor no frontend):
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `MAPTILER_API_KEY`
- `ORS_API_KEY`
- `PEXELS_API_KEY` (ou `UNSPLASH_ACCESS_KEY`)

3. Suba o servidor:
```bash
npm run dev
```

## Autenticação

Todos os endpoints privados exigem:

`Authorization: Bearer <access_token>`

O token deve ser o access token do Supabase Auth do usuário logado. O backend valida o token com o Supabase e injeta `req.user`.

## Endpoints

### Itinerários
- `POST /api/itineraries/generate`  
Gera roteiro, geocodifica, busca imagem e salva.

- `GET /api/itineraries`  
Lista roteiros do usuário.

- `GET /api/itineraries/:id`  
Retorna roteiro completo.

- `DELETE /api/itineraries/:id`  
Remove roteiro.

- `POST /api/itineraries/:id/favorite`  
Payload: `{ "is_favorite": true }`

- `POST /api/itineraries/:id/duplicate`  
Duplica roteiro do usuário.

- `POST /api/itineraries/:id/feedback`  
Payload: `{ "rating": "up" | "down" }`

### Rotas (ORS)
- `POST /api/route`
- `POST /api/optimize`

### Sugestões de viagem
- `POST /api/trip-suggestions`

### Gamificação
- `GET /api/gamification`

## Testes

```bash
npm test
```

## Exemplos de payloads

### Gerar itinerário
```json
{
  "destination": "Lisboa, Portugal",
  "days": 4,
  "budget_level": "mid",
  "travel_style": "culture",
  "pace": "balanced",
  "companions": "couple",
  "season": "spring",
  "preferences": ["gastronomia", "historia"]
}
```

### ORS Route
```json
{
  "profile": "driving-car",
  "stops": [
    { "lat": -25.43, "lng": -49.27 },
    { "lat": -25.44, "lng": -49.28 }
  ]
}
```

## Gamificação (automática no signup)

Um registro de gamificação é criado automaticamente quando o usuário é criado no Supabase Auth.
O frontend não precisa inicializar nada e não deve usar `localStorage` como fonte de verdade.

### Cenários de teste esperados

- Usuário A cria conta → pontos = 0, level = 1, streak = 0.
- Usuário B cria conta → pontos = 0, level = 1, streak = 0.
- Usuário A ganha pontos → B continua zerado.
- Usuário B ganha pontos → A não é afetado.
- Usuário não consegue acessar gamificação de outro usuário.
- Deletar usuário não afeta gamificação de outros.
