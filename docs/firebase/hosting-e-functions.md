# Hosting e Functions por ambiente

- Desenvolvimento usa npm run dev e os emuladores do projeto demo-lolly-closet.
- Homologacao usa npm run build:staging, firebase.hosting.staging.json e o projeto lolly-homologacao.
- Producao usa npm run build, firebase.json e o projeto lojas-lolly.

Para publicar apenas Hosting, selecione --only hosting, --project e --config
explicitamente. O hook predeploy verifica projeto, pasta e ambiente das paginas.
Para Functions e regras do Firestore, use firebase.json e o projeto explicito.
