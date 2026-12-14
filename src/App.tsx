import {
  Mesh2HairWorkspace,
  type ExampleModelId,
  type PipelineStageImages,
} from '@vibegameengine/plugin-mesh2hair';
import defaultTripoModelUrl from '../example/Tripo-raw-head-hair-beard.glb?url';
import femaleLongModelUrl from '../example/gitl hair.glb?url';
import step1ChromaKeyGlbUrl from './assets/images/pipeline_step1_chromakey_glb_1797258585544.jpg';
import step2SemanticZonesUrl from './assets/images/pipeline_step2_semantic_zones_1797258587864.jpg';
import step3StrandsGroomUrl from './assets/images/pipeline_step3_strands_groom_1797258586833.jpg';
import step4PhysicsExportUrl from './assets/images/pipeline_step4_physics_export_1797258588464.jpg';

const EXAMPLE_MODELS: Record<ExampleModelId, { url: string; name: string }> = {
  tripoMale: {
    url: defaultTripoModelUrl,
    name: 'Tripo-raw-head-hair-beard.glb',
  },
  femaleLong: {
    url: femaleLongModelUrl,
    name: 'gitl hair.glb',
  },
};

const PIPELINE_IMAGES: PipelineStageImages = {
  step1ChromaKeyGlb: step1ChromaKeyGlbUrl,
  step2SemanticZones: step2SemanticZonesUrl,
  step3StrandsGroom: step3StrandsGroomUrl,
  step4PhysicsExport: step4PhysicsExportUrl,
};

export default function App() {
  return (
    <Mesh2HairWorkspace
      exampleModels={EXAMPLE_MODELS}
      initialExampleId="femaleLong"
      pipelineImages={PIPELINE_IMAGES}
    />
  );
}
