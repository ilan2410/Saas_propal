import { NextRequest, NextResponse } from 'next/server';

// Le code d'autorisation n'est pas utilisé par le flux JWT.
export function GET(request: NextRequest) {
  const granted = request.nextUrl.searchParams.has('code') && !request.nextUrl.searchParams.has('error');
  const message = granted
    ? 'Revenez dans les paramètres d’intégration PropoBoost et cliquez sur « Tester et enregistrer ».'
    : 'Revenez dans PropoBoost et vérifiez la configuration dans DocuSign avant de réessayer.';
  return new NextResponse(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Autorisation DocuSign</title><main><h1>Autorisation DocuSign</h1><p>${message}</p></main></html>`, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
