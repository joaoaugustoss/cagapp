# CagApp 💩

Aplicativo Web Progressivo (**PWA**) em **Google Material 3 (GM3)** para o casal acompanhar seus registros de cocô — simples, em português, instalável no celular e sincronizado via **Google Sheets + Google Apps Script**, hospedado no **GitHub Pages (`github.io`)**.

## Funcionalidades

- **Botão "Caguei" (+1)**: Um toque adiciona `+1` na contagem, salva a data/hora como último cocô e oferece botão **Desfazer** no snackbar.
- **Sequências (Streaks)**:
  - **Dias cagando**: dias consecutivos indo ao banheiro (+ recorde histórico e aviso amigável caso ainda não tenha ido hoje).
  - **Dias sem cagar**: quantos dias se passaram sem ir (+ maior pausa registrada).
- **Modo Casal**: Seletor rápido de perfil, placar frente a frente, contagem combinada, dias em sincronia e histórico recente compartilhado.
- **Histórico & Calendário**: Calendário mensal com marcação por pessoa, filtro por dia e opção de adicionar/remover registros anteriores.
- **Google Material 3**: Tema claro e escuro automático, navegação adaptativa (Bottom Bar no celular e Navigation Rail no desktop) e offline-first.
- **Sincronização Google Sheets**: Dois celulares sempre sincronizados usando uma planilha simples + **Link mágico** para configurar o celular do seu amor em 1 toque.

## Como conectar ao Google Sheets (2 minutos)

1. Crie uma nova planilha no [Google Sheets](https://sheets.google.com) (ex.: **CagApp**).
2. Abra **Extensões → Apps Script**.
3. Apague o código padrão e cole todo o conteúdo de [`apps-script/Code.gs`](apps-script/Code.gs).
4. *(Opcional)* Defina uma senha em `API_SECRET` no topo do arquivo.
5. Clique em **Implantar → Nova implantação → Tipo: App da Web**:
   - **Executar como**: `Eu`
   - **Quem pode acessar**: `Qualquer pessoa`
6. Copie a URL terminada em `/exec`, abra o **CagApp → Configurações (⚙)**, cole a URL e toque em **Salvar e sincronizar**.
7. Toque em **Link mágico pro mozão** e envie no WhatsApp para configurar o segundo celular automaticamente!

## Instalar no celular

- **Android (Chrome)**: Abra o link do GitHub Pages e toque em **⋮ → Instalar aplicativo** (ou **Adicionar à tela inicial**).
- **iOS (Safari)**: Toque em **Compartilhar → Adicionar à Tela de Início**.
