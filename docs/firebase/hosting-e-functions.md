# Hosting e Functions por ambiente

- Desenvolvimento usa npm run dev e os emuladores do projeto demo-lolly-closet.
- Homologacao usa npm run build:staging, firebase.hosting.staging.json e o projeto lolly-homologacao.
- Producao usa npm run build, firebase.json e o projeto lojas-lolly.

Para publicar apenas Hosting, selecione --only hosting, --project e --config
explicitamente. O hook predeploy verifica projeto, pasta e ambiente das paginas.
Para Functions e regras do Firestore, use firebase.json e o projeto explicito.

Configure CLOUDINARY_CLOUD_NAME com o nome publico da conta compartilhada
em app/.env.staging e functions/.env.lolly-homologacao. O CLI le o dotenv
das Functions antes de montar o pacote, que nao inclui esse arquivo.

O Secret Manager de homologacao precisa de CLOUDINARY_STAGING_API_KEY e
CLOUDINARY_API_SECRET do par aprovado para esse ambiente. Mantenha as
credenciais fora do dotenv e do build do frontend.
