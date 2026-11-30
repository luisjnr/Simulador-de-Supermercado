# 0.8.0 — Controles móveis e personagens

## Controles
- Botões HTML nativos sobre as coordenadas das dez prateleiras; seleção disponível durante o expediente em modo consulta.
- Seletor acessível, atalhos entre mapa e catálogo, alvos de toque maiores e feedback sem deslocar os botões.
- Catálogo atualizado somente quando os dados mudam, com preservação da quantidade de reposição e confirmação de preço sem remover o botão tocado.

## Personagens e cenário
- Dez folhas de caminhada com oito quadros derivadas dos sprites existentes. Os originais foram preservados.
- Orientação horizontal, sombras, movimento sutil em repouso e pausa para avaliar produtos.
- Falas em balões: chegada, compra, estoque esgotado, preço, pagamento e despedida. Opção de desligar os balões e suporte a preferência de movimento reduzido.
- Indicadores de atividade nos caixas; detalhes discretos de piso, vegetação e sinalização.

## Economia e estabilidade
- Reposição rejeita quantidades inválidas; preço mínimo consistente com os controles.
- Reinício restaura preços originais; mercadoria não paga retorna ao estoque.
- Filas não recalculam trajetos de clientes com posição inalterada; recuperação de rota tem limite de tentativas.

## Validação
- TypeScript e build de produção: aprovados.
- Teste de lógica com camada visual simulada: dez setores, trinta produtos e três dias completos (20, 25 e 28 clientes), sem clientes remanescentes ao fechar. Inclui limites de estoque, reposição, preços, reinício e desbloqueio.
- Teste visual e de toque em navegador real: não executado porque a política do navegador do ambiente bloqueou a navegação. Recomenda-se conferir em Android e iOS antes de publicar.
- Aviso não impeditivo do Vite: bundle Phaser acima de 500 kB minificado.

## Entrega
Código-fonte, assets, lockfile e `dist/` compilado. Dependências e histórico Git não incluídos; use `npm ci` para reconstruir o projeto. Não há alterações no repositório remoto.
