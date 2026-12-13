use std::{net::Ipv4Addr, sync::Arc};

use rustls::{
    ClientConfig, DigitallySignedStruct, Error, RootCertStore, SignatureScheme,
    client::{
        danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        verify_server_cert_signed_by_trust_anchor,
    },
    crypto::{WebPkiSupportedAlgorithms, verify_tls12_signature, verify_tls13_signature},
    pki_types::{CertificateDer, ServerName, UnixTime, pem::PemObject},
    server::ParsedCertificate,
};

use crate::ClientError;

const RIOT_CA: &[u8] = include_bytes!("../certs/riotgames.pem");

pub(crate) fn config() -> Result<ClientConfig, ClientError> {
    let mut roots = RootCertStore::empty();
    roots
        .add(CertificateDer::from_pem_slice(RIOT_CA).map_err(|_| ClientError::TlsConfiguration)?)
        .map_err(|_| ClientError::TlsConfiguration)?;
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let verifier = LoopbackVerifier {
        roots,
        algorithms: provider.signature_verification_algorithms,
    };
    Ok(ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|_| ClientError::TlsConfiguration)?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(verifier))
        .with_no_client_auth())
}

#[derive(Debug)]
struct LoopbackVerifier {
    roots: RootCertStore,
    algorithms: WebPkiSupportedAlgorithms,
}

impl ServerCertVerifier for LoopbackVerifier {
    fn verify_server_cert(
        &self,
        leaf: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        if *server_name != ServerName::from(Ipv4Addr::LOCALHOST) {
            return Err(Error::General("LCU TLS requires 127.0.0.1".into()));
        }
        verify_server_cert_signed_by_trust_anchor(
            &ParsedCertificate::try_from(leaf)?,
            &self.roots,
            intermediates,
            now,
            self.algorithms.all,
        )?;
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        verify_tls12_signature(message, cert, signature, &self.algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        verify_tls13_signature(message, cert, signature, &self.algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algorithms.supported_schemes()
    }
}

#[cfg(test)]
mod tests {
    use rcgen::{BasicConstraints, CertificateParams, CertifiedIssuer, DnType, IsCa, KeyPair};
    use rustls::CertificateError;

    use super::*;

    #[test]
    fn trusts_a_ca_signed_leaf_only_on_loopback_despite_a_different_san() {
        let mut ca = CertificateParams::default();
        ca.distinguished_name.push(DnType::CommonName, "Test CA");
        ca.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let ca = CertifiedIssuer::self_signed(ca, KeyPair::generate().unwrap()).unwrap();
        let params = CertificateParams::new(vec!["lcu.example".into()]).unwrap();
        let key = KeyPair::generate().unwrap();
        let trusted = params.signed_by(&key, &ca).unwrap();
        let untrusted = params.self_signed(&key).unwrap();
        let mut roots = RootCertStore::empty();
        roots.add(ca.der().clone()).unwrap();
        let verifier = LoopbackVerifier {
            roots,
            algorithms: rustls::crypto::aws_lc_rs::default_provider()
                .signature_verification_algorithms,
        };
        let now = UnixTime::now();
        let localhost = ServerName::from(Ipv4Addr::LOCALHOST);
        let other_host = ServerName::try_from("lcu.example").unwrap();
        assert!(
            verifier
                .verify_server_cert(trusted.der(), &[], &localhost, &[], now)
                .is_ok()
        );
        assert!(
            verifier
                .verify_server_cert(trusted.der(), &[], &other_host, &[], now)
                .is_err()
        );
        assert!(matches!(
            verifier.verify_server_cert(untrusted.der(), &[], &localhost, &[], now),
            Err(Error::InvalidCertificate(CertificateError::UnknownIssuer))
        ));
    }
}
