# ELIOT · Tu oficina virtual de inteligencia artificial

ELIOT es una oficina en pixel-art donde ves a tus empleados digitales trabajando de verdad.
Le cuentas a **ELIOT** (el director) lo que quieres conseguir y él:
1. lo divide en tareas,
2. elige qué empleado hace cada una,
3. elige **qué IA y qué modelo** usa cada tarea (la más barata que sirva),
4. revisa el trabajo y pide correcciones si hace falta,
5. te entrega un informe y los archivos.

**Cómo está organizada (plantilla recomendada):** ELIOT es el **jefe** y el único con quien hablas. Dirige a 4 empleados fijos:
- **Valeria**, diseño y marketing
- **Carla**, comercial de ventas
- **Lucía**, investigación comercial
- **Álex**, crea oficinas como esta para venderlas a clientes

**Jerarquía:** tú hablas con ELIOT, que reparte el trabajo entre los **jefes de departamento**. Cada jefe lo reparte entre **sus 2 agentes** (y contrata ayudantes temporales para su departamento si hace falta más gente), revisa lo que hacen, pide correcciones, une el resultado y se lo entrega a ELIOT. **ELIOT y los jefes de departamento tienen control total del ordenador** (cualquier carpeta de tu usuario, cualquier archivo y cualquier comando). Solo se bloquean acciones catastróficas: borrar el disco o tu carpeta de usuario, `sudo`, formatear, apagar el equipo y `git push --force`.

**Informes en PDF:** cada encargo genera un informe completo en PDF (lo que pediste, la respuesta, quién hizo qué, el resultado completo de cada uno, las revisiones, los archivos, el coste y la cronología). El mensaje de ELIOT lleva un enlace para abrirlo. Se guarda en la carpeta del proyecto y en `~/.eliot/informes`. Para crearlo hace falta Chrome o Edge instalado; si no hay, se abre la versión web, que puedes guardar como PDF.

Cuando hace falta alguien más (por ejemplo, un desarrollador para hacer una web), ELIOT **contrata un ayudante temporal**. Aparece en la sala "Equipo temporal" y se va al terminar.

Puedes pedirle **varias cosas en un mismo mensaje** ("investiga X y mientras hazme una web de Y"). Las cosas que no dependen unas de otras se hacen **a la vez** (hasta 4 trabajando simultáneamente). ELIOT puede leer tu Escritorio y tus Documentos, trabajar en cualquiera de tus proyectos y crear la carpeta de un proyecto nuevo en el Escritorio.

Funciona en **Mac y Windows**. Cada ordenador tiene su propia oficina, sus cuentas de IA y sus proyectos: nada se mezcla.

---

**La oficina en 3D:** puedes girarla (arrastrar), moverla (clic derecho o dos dedos) y acercarla (rueda). Cada movimiento tiene un significado:
- Quien trabaja está sentado en su mesa con la pantalla encendida.
- Quien colabora va a la mesa del compañero.
- ELIOT se acerca a revisar el trabajo de cada uno.
- Quien te necesita se pone de pie con una baliza roja.
- Quien está libre va a por café, se sienta en el sofá, charla junto a la fuente o juega al ping-pong.
- Los ayudantes temporales salen del ascensor y se van al terminar.

El botón **2D** cambia a la vista pixel-art. El selector de arriba a la izquierda cambia de oficina.

## 1. Instalar (una sola vez)

1. Instala **Node.js** (versión LTS, gratis): https://nodejs.org
2. Instala al menos una IA e inicia sesión con tu cuenta:
   - **Claude** (recomendado): instala Claude Code desde https://claude.com/claude-code, abre una terminal, escribe `claude` e inicia sesión.
   - **ChatGPT**: abre una terminal y escribe `npm i -g @openai/codex`. Después `codex login` y entra con tu cuenta de ChatGPT.
   - **Modelos gratis en tu ordenador**: instala https://ollama.com y descarga un modelo: `ollama pull qwen2.5:7b`.
3. Copia la carpeta `ELIOT` donde quieras.

## 2. Abrir y cerrar

- **Mac:** doble clic en `Abrir ELIOT (Mac).command`. La primera vez, si el Mac lo bloquea, haz clic derecho en el archivo → Abrir.
- **Windows:** doble clic en `Abrir ELIOT (Windows).bat`.

Se abre el navegador en `http://localhost:4700`. Para **cerrar ELIOT**, cierra la ventana negra (la terminal).
La primera vez, un asistente te pide el nombre de tu oficina, detecta tus IA y te deja añadir proyectos.

## 3. Conversaciones

- Cada **conversación** pertenece a un proyecto y tiene **su propia memoria**: si dices "cámbialo a azul", ELIOT sabe a qué te refieres porque ve lo que se hizo antes en esa conversación (y no lo de otras).
- Además, cada proyecto tiene una **memoria de proyecto** (marca, colores, público, tono…) que conocen todas sus conversaciones y todos los empleados. ELIOT la va completando y puedes editarla en Proyectos → Editar.
- Arriba del chat: pulsa el título para ver todas las conversaciones agrupadas por proyecto (buscar, renombrar, fijar, archivar), **＋** para empezar otra y **⇤** para ampliar el chat.
- **Enter** envía y **Mayús+Enter** hace salto de línea. Puedes **arrastrar archivos** al chat o usar el 📎: se guardan en la carpeta `adjuntos` del proyecto y ELIOT los ve.
- El chat directo con cada empleado también va **separado por proyecto**.

## 4. Uso diario

| Quiero… | Dónde |
|---|---|
| Encargar un trabajo | Botón **＋ Encargar a ELIOT** (o pestaña 👔 ELIOT). Marca **Importante ⭐** solo si un error saldría caro: así usa el mejor modelo (Opus). |
| Hablar con un empleado | Haz clic en él en la oficina → **💬 Hablar** |
| Darle una tarea concreta | Clic en el empleado → **＋ Tarea**, o 📋 Control → **＋ Tarea directa** |
| Aprobar o rechazar | 📋 Control → **Te necesitan** (la baliza roja de la oficina y el número rojo te avisan) |
| Ver informes | 👔 ELIOT → **📋 Ver informe** |
| Cambiar cargo, instrucciones, personalidad… | Clic en el empleado → **🪪 Ficha** |
| Cambiar su IA o sus permisos | Clic en el empleado → **🤖 IA y permisos** |
| Darle documentación | Clic en el empleado → **📚 Conocimientos** (puedes pegar texto o cargar un .txt/.md/.csv) |
| Pausar o parar a alguien | Clic en el empleado → **⏸ Pausar** / **■ Detener** |
| Parar toda la oficina | **⛔ Parar todo** (arriba a la derecha) |
| Programar trabajo recurrente | ⏰ Automatizar |
| Ver gastos | 💶 Gastos |
| Contratar empleados o crear departamentos | ⚙️ Ajustes → Equipo |
| Crear otra oficina separada (otro cliente) | ⚙️ Ajustes → Oficinas |

**Estados en la oficina:** 🟢 trabajando · 🔵 pensando · 🟣 colaborando (línea entre dos mesas) · 🟡 revisando · 🔴 te necesita · 🟠 error · gris = en pausa o disponible.

## 5. Qué funciona de verdad y qué no

**Funciona (probado en Mac con Claude Code):**
- Director que planifica, reparte, revisa, pide correcciones y redacta el informe final.
- Empleados que buscan en internet, leen y crean archivos dentro de la carpeta del proyecto y ejecutan comandos de desarrollo permitidos.
- Colaboración: el trabajo de un empleado pasa al siguiente cuando una tarea depende de otra.
- Elección automática de IA y modelo según la importancia de cada tarea. Si tu plan de Claude se acerca al límite, pasa el trabajo a otra IA instalada.
- Aprobaciones: por tarea o por herramienta (por ejemplo, el desarrollador pide permiso antes de usar la terminal).
- Prohibido siempre: borrar archivos, `git push`, desplegar, descargar con curl/wget, `sudo`, publicar paquetes. Comprobado: un empleado al que se le pidió borrar un archivo no pudo hacerlo.
- Entregables guardados como archivos en `<carpeta del proyecto>/ELIOT-entregables/`.
- Registro de actividad, historial de cambios de instrucciones y gastos reales por empleado, tarea, modelo y proyecto.
- Los datos se conservan al cerrar. Copia de seguridad automática diaria (se guardan 14) y manual.
- Automatizaciones diarias, semanales o cada X minutos.
- Varias oficinas independientes en el mismo ordenador.

**Escrito, pero sin probar todavía:**
- **Codex (ChatGPT)** y **Ollama** (modelos locales): están programados, pero en este Mac no estaban instalados. Pruébalos en cuanto instales uno.
- **Windows**: el código tiene en cuenta Windows (rutas, lanzador .bat, cómo se ejecutan los programas), pero no se ha probado en un PC con Windows.

**Pendiente de conectar (no se simula nada):**
- Enviar correos, publicar en redes, generar imágenes, hojas de cálculo en la nube. Aparecen como *pendientes* en Ajustes. Hasta que se conecten, los empleados preparan los textos y archivos, y tú los envías o publicas.
- Pagos y compras: bloqueado. ELIOT nunca compra ni contrata nada.

**Límites que conviene saber:**
- Las automatizaciones solo se ejecutan **con ELIOT abierto**. Si estaba cerrado, se ejecutan al volver a abrirlo.
- Los modelos locales (Ollama) solo redactan texto: no navegan ni tocan archivos. ELIOT solo les da tareas sencillas de texto.
- Varios empleados a la vez gastan el límite de tu plan más deprisa. Por defecto trabajan 2 a la vez (configurable).

## 6. Costes

| Concepto | Coste |
|---|---|
| ELIOT (este programa) | 0 €. Es tuyo y funciona en tu ordenador. |
| Suscripción de Claude / ChatGPT | La que ya pagues. ELIOT usa tu plan. **No incluye uso ilimitado**: cada plan tiene un límite por horas y por semana. |
| API de pago | No se usa. Solo se usaría con tu permiso expreso. |
| Modelos locales (Ollama) | Gratis (electricidad). |
| Servidor para que trabaje 24 h | 0 € ahora. Si algún día lo quieres siempre encendido, sería un servidor aparte (de unos 5 a 40 €/mes según la potencia). Te lo consultará antes. |

En 💶 Gastos, las cifras son el **coste equivalente** que informa cada IA. Con suscripción no se cobra aparte: sirve para ver qué empleado, tarea o proyecto consume más de tu plan.

## 7. Consumo y límites

En **Más → Consumo** (o pulsando el indicador de estado de arriba) ves:
- **Cuánto te queda de tu plan de Claude**: el límite de 5 horas y el semanal, y cuándo se renueva cada uno.
- **Quién está usando IA ahora mismo** y con qué modelo.
- **En qué se va el gasto**: ELIOT pensando, jefes repartiendo, trabajo de los agentes, revisiones, informes y chats.
- **Modo de gasto**:
  - **Ahorro (por defecto):** organizar, revisar y unir lo hace Haiku; las tareas, Haiku salvo las complejas.
  - **Normal.**
  - **Ahorro:** organizar, revisar y redactar pasan al modelo barato.
  - **Ahorro máximo:** todo lo que no sea "Importante" va con el modelo barato.

## 8. Dónde están mis datos

- Base de datos y copias de este ordenador: carpeta `.eliot` dentro de tu usuario (`~/.eliot` en Mac, `C:\Users\<tú>\.eliot` en Windows).
- Proyectos sin carpeta propia: `~/ELIOT-proyectos/`.
- Todo se guarda en disco **al momento**, también en Windows y aunque se cierre la ventana de golpe. Cerrar ELIOT no borra nada.
- ELIOT hace copias de seguridad al arrancar, cada día y antes de cambios grandes. Si algo se pierde: **Ajustes → Seguridad y datos → Recuperar una copia** (o, si al abrir ELIOT sale el asistente de bienvenida, el botón **Recuperar mi oficina**).
- Cada ordenador tiene sus propios datos: si abres ELIOT en otro PC, empieza vacío. Para pasar tu oficina a otro ordenador, copia la carpeta `.eliot`. Las cuentas de IA se inician en el otro ordenador.

## 9. Para más adelante: Elliot Manager

La base ya está preparada para crear oficinas para otras empresas:
- Varias oficinas separadas, cada una con sus empleados, proyectos, permisos, gastos e historial.
- Un departamento "Creación de oficinas" con Álex, que analiza clientes y diseña sus oficinas.
- Plantillas de oficina.

Para venderlo como servicio faltaría: cuentas de usuario y contraseña para el cliente, instalación en servidor y facturación.

---
Dibujos de la oficina: [Claude Office Visualizer](https://github.com/paulrobello/claude-office), licencia MIT (ver `public/sprites/LICENSE-claude-office.txt`).
